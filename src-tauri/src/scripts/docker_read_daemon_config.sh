if [ -e /etc/docker/daemon.json ] || [ -L /etc/docker/daemon.json ] || { [ -d /etc/docker ] && [ ! -x /etc/docker ]; }; then
  cat /etc/docker/daemon.json
else
  echo '{}'
fi
