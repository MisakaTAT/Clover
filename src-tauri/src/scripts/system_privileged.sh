has() {
  command -v "$1" >/dev/null 2>&1
}

fail() {
  echo "$1" >&2
  exit 1
}

# The executor closes stdin immediately when no password was supplied.
PASS=''
if IFS= read -r PASS_B64; then
  PASS="$(printf '%s' "$PASS_B64" | base64 -d)" || exit 1
  unset PASS_B64
fi

run() {
  if [ "$(id -u)" = 0 ]; then
    "$@"
  elif has sudo; then
    if [ -n "$PASS" ]; then
      printf '%s\n' "$PASS" | sudo -S -p '' -k -v >/dev/null 2>&1 || fail __ERR_BAD_SUDO_PASSWORD__
      printf '%s\n' "$PASS" | sudo -S -p '' "$@"
    else
      sudo -n true >/dev/null 2>&1 || fail __ERR_SUDO_NONINTERACTIVE__
      sudo -n "$@"
    fi
  elif [ -n "$PASS" ] && has su; then
    printf '%s\n' "$PASS" | su -c true root >/dev/null 2>&1 || fail __ERR_BAD_SU_PASSWORD__
    printf '%s\n' "$PASS" | su -c 'exec "$@"' -- root sh "$@"
  else
    fail __ERR_NO_SUDO__
  fi
}
