if has systemctl; then
  run systemctl restart docker.service || run systemctl restart docker || fail __ERR_SYSTEMCTL__
elif has rc-service; then
  run rc-service docker restart || fail __ERR_RC_SERVICE__
elif has service; then
  run service docker restart || fail __ERR_SERVICE_OP__
else
  fail __ERR_NO_MANAGER__
fi
