TMP_PATH=__TMP_PATH__
trap 'rm -f "$TMP_PATH"' EXIT
run install -m 0644 "$TMP_PATH" /etc/docker/daemon.json
