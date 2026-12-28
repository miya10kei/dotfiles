#!/usr/bin/env bash
set -euo pipefail
docker version --format 'server={{.Server.Version}}'
docker buildx inspect | grep -iE 'buildkit version|snapshotter' || true
docker info 2> /dev/null | grep -i 'storage driver'
b() {
  local d=$1 t=$2 s=$SECONDS
  shift 2
  docker build "$@" --build-arg DKID=999 --build-arg GID=1000 --build-arg GNAME=dev \
    --build-arg UID=1000 --build-arg UNAME=dev --secret id=GITHUB_TOKEN,env=GITHUB_TOKEN \
    --progress plain --tag "$t" "$d" > "/tmp/$t.log" 2>&1 || { tail -50 "/tmp/$t.log"; exit 1; }
  echo "TIME $t $((SECONDS - s))"
}
echo "== mini repro of --no-cache-filter"
mkdir -p /tmp/mini
printf 'FROM ubuntu:26.04 AS a\nRUN mkdir -p /o/h; date +%%N | tee /o/h/v\nFROM ubuntu:26.04\nRUN echo hi > /q\nCOPY --from=a /o/ /\n' > /tmp/mini/Dockerfile
for i in 1 2 3; do
  docker build -q --no-cache-filter a -t "mini$i" /tmp/mini > /dev/null
  docker run --rm "mini$i" cat /h/v
done
h() {
  # shellcheck disable=SC2016
  docker run --rm --user root "$1" bash -c 'cd /home/dev/.local
    for p in share/mise/installs/pipx-aws-sam-cli bin/mise share/claude; do
      find "$p" -printf "%y %m %u %g %p %l\n" | sort
      find "$p" -type f -print0 | sort -z | xargs -0 sha256sum
    done
    getfattr -Rd -m - bin/mise 2>/dev/null; stat -c "%y %n" bin/mise share/claude share/mise/installs/pipx-aws-sam-cli' > "/tmp/$1.h"
}
for i in 1 2 3; do b . "new$i" --build-arg "MISE_REFRESH=$i"; h "new$i"; done
echo "== diff new2 new3"
diff /tmp/new2.h /tmp/new3.h | cut -c1-200 | head -40 || true
