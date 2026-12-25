export PATH="$PATH:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

fail() {
  printf '%s\n' "$1" >&2
  exit 1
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

unset credential SUDO_ASKPASS CLOVER_SUDO_B64
command -v sudo >/dev/null 2>&1 || fail __ERR_NO_SUDO__
mode=$1
target=$2
if [ "$mode" = askpass ]; then
  IFS= read -r credential || fail __ERR_BAD_SUDO_PASSWORD__
  dir=$(mktemp -d) || fail __ERR_SUDO_COMMAND__
  helper="$dir/askpass"
  trap 'rm -f "$helper"; rmdir "$dir"' EXIT
  trap 'exit 1' HUP INT TERM
  prepare_askpass
  askpass true </dev/null >/dev/null 2>&1 || fail __ERR_BAD_SUDO_PASSWORD__
else
  sudo -n true </dev/null >/dev/null 2>&1 || fail __ERR_SUDO_NONINTERACTIVE__
fi

if [ "$target" = stdio ]; then
  if command -v docker >/dev/null 2>&1; then
    set -- docker -H "unix://$3" system dial-stdio
  elif command -v socat >/dev/null 2>&1; then
    set -- socat - "UNIX-CONNECT:$3"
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
else
  exec sudo -n -- sh -c "$launch" sh "$@"
fi
