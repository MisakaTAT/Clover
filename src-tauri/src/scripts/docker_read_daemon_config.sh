for cfg in \
  /var/packages/ContainerManager/etc/dockerd.json \
  /var/packages/Docker/etc/dockerd.json \
  /etc/docker/daemon.json; do
  dir=${cfg%/*}
  if [ -e "$cfg" ] || [ -L "$cfg" ] || { [ -d "$dir" ] && [ ! -x "$dir" ]; }; then
    cat "$cfg"
    exit $?
  fi
done
echo '{}'
