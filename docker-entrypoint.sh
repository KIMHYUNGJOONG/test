#!/bin/sh
# Run the ledger as the unprivileged "node" user. Older deployments created /data as root,
# so hand the data folder to that user first; if the folder cannot be taken over, keep running as root.
set -e
if [ "$(id -u)" = "0" ]; then
  mkdir -p /data
  chown -R node:node /data 2>/dev/null || echo "경고: /data 소유자를 node로 바꾸지 못했습니다." >&2
  if setpriv --reuid=node --regid=node --init-groups test -w /data; then
    exec setpriv --reuid=node --regid=node --init-groups "$@"
  fi
  echo "경고: node 사용자가 /data에 쓸 수 없어 root로 실행합니다. 데이터 폴더 권한을 확인하세요." >&2
fi
exec "$@"
