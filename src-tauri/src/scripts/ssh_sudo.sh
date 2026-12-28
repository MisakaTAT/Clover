export PATH="$PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

dir=''
helper=''
cleanup() {
  [ -n "$helper" ] && rm -f "$helper"
  [ -n "$dir" ] && rmdir "$dir" 2>/dev/null || true
  helper=''
  dir=''
}

# Pick the first writable directory that allows script execution (skips noexec /tmp on hosts like Synology DSM).
pick_askpass_dir() {
  for base in "${TMPDIR:-/tmp}" /var/tmp "${XDG_RUNTIME_DIR:-}" "${HOME:-}"; do
    [ -n "$base" ] && [ -d "$base" ] && [ -w "$base" ] || continue
    cand=$(mktemp -d "${base%/}/.clover-askpass.XXXXXX" 2>/dev/null) || continue
    probe="$cand/probe"
    if printf '#!/bin/sh\nexit 0\n' >"$probe" 2>/dev/null && chmod 700 "$probe" 2>/dev/null && "$probe" >/dev/null 2>&1; then
      rm -f "$probe"
      dir="$cand"
      helper="$dir/askpass"
      return 0
    fi
    rm -f "$probe"
    rmdir "$cand" 2>/dev/null || true
  done
  return 1
}

# Recreate the self-removing helper for each sudo, including hosts with no ticket cache.
prepare_askpass() {
  cat >"$helper" <<'ASKPASS' || fail __ERR_SUDO_COMMAND__
#!/bin/sh
encoded=$CLOVER_SUDO_B64
unset CLOVER_SUDO_B64
rm -f "$0"
printf '%s' "$encoded" | base64 -d || exit 1
printf '\n'
ASKPASS
  chmod 700 "$helper" || fail __ERR_SUDO_COMMAND__
}

askpass() {
  SUDO_ASKPASS="$helper" CLOVER_SUDO_B64="$credential" sudo -A -p '' -- "$@"
}

authenticate_via_stdin() {
  printf '%s' "$credential" | base64 -d >/dev/null 2>&1 || fail __ERR_BAD_SUDO_PASSWORD__
  {
    printf '%s' "$credential" | base64 -d
    printf '\n'
  } | sudo -S -p '' -v >/dev/null 2>&1 || fail __ERR_BAD_SUDO_PASSWORD__
  if sudo -n true </dev/null >/dev/null 2>&1; then
    mode=noninteractive
    return 0
  fi
  if [ "$target" = command ]; then
    mode=stdin
    return 0
  fi
  fail __ERR_SUDO_COMMAND__
}

unset credential SUDO_ASKPASS CLOVER_SUDO_B64
command -v sudo >/dev/null 2>&1 || fail __ERR_NO_SUDO__
mode=$1
target=$2
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
if [ "$mode" = askpass ]; then
  IFS= read -r credential || fail __ERR_BAD_SUDO_PASSWORD__
  if pick_askpass_dir; then
    prepare_askpass
    if ! askpass true </dev/null >/dev/null 2>&1; then
      # If helper was executed and removed itself, sudo rejected the credential; do not retry.
      [ -e "$helper" ] || fail __ERR_BAD_SUDO_PASSWORD__
      cleanup
      authenticate_via_stdin
    fi
  else
    authenticate_via_stdin
  fi
else
  sudo -n true </dev/null >/dev/null 2>&1 || fail __ERR_SUDO_NONINTERACTIVE__
fi

if [ "$target" = stdio ]; then
  if bridge=$(command -v docker 2>/dev/null); then
    set -- "$bridge" -H "unix://$3" system dial-stdio
  elif bridge=$(command -v socat 2>/dev/null); then
    set -- "$bridge" - "UNIX-CONNECT:$3"
  else
    fail __ERR_STDIO_BRIDGE_MISSING__
  fi
  if [ "$mode" = noninteractive ]; then
    printf '__CLOVER_STDIO_READY__\n'
    exec sudo -n -- "$@"
  fi
else
  set -- sh -c "$3"
fi

# Signal readiness from inside sudo so a second challenge cannot consume any HTTP bytes.
# Drop even variables explicitly allowed by the remote sudoers env_keep policy.
launch='
  unset CLOVER_SUDO_B64 SUDO_ASKPASS
  export PATH="$PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
  printf "__CLOVER_STDIO_READY__\n"
  exec "$@"
'
if [ "$mode" = askpass ]; then
  prepare_askpass
  askpass sh -c "$launch" sh "$@"
elif [ "$mode" = stdin ]; then
  {
    printf '%s' "$credential" | base64 -d
    printf '\n'
  } | sudo -S -p '' -- sh -c "$launch" sh "$@"
else
  exec sudo -n -- sh -c "$launch" sh "$@"
fi
