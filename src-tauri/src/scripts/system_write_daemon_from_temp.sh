target=/etc/docker/daemon.json
if [ -d /var/packages/ContainerManager/etc ] || [ -e /var/packages/ContainerManager/etc/dockerd.json ]; then
  target=/var/packages/ContainerManager/etc/dockerd.json
elif [ -d /var/packages/Docker/etc ] || [ -e /var/packages/Docker/etc/dockerd.json ]; then
  target=/var/packages/Docker/etc/dockerd.json
fi
run sh -c '
  mkdir -p "$1" || exit 1
  if command -v install >/dev/null 2>&1; then
    install -m 0644 "$2" "$3"
  else
    cp "$2" "$3" && chmod 0644 "$3"
  fi
' _ "${target%/*}" __TMP_PATH__ "$target"
