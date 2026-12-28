if [ -x /usr/syno/bin/synopkg ] || has synopkg; then
  synopkg_bin=/usr/syno/bin/synopkg
  [ -x "$synopkg_bin" ] || synopkg_bin=$(command -v synopkg)
  if [ -d /var/packages/ContainerManager ]; then
    run "$synopkg_bin" restart ContainerManager || fail __ERR_SERVICE_OP__
  elif [ -d /var/packages/Docker ]; then
    run "$synopkg_bin" restart Docker || fail __ERR_SERVICE_OP__
  else
    fail __ERR_NO_MANAGER__
  fi
elif has systemctl; then
  run systemctl restart docker.service || run systemctl restart docker || fail __ERR_SYSTEMCTL__
elif has rc-service; then
  run rc-service docker restart || fail __ERR_RC_SERVICE__
elif has service; then
  run service docker restart || fail __ERR_SERVICE_OP__
else
  fail __ERR_NO_MANAGER__
fi
