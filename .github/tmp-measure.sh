#!/usr/bin/env bash
set -euo pipefail
b() {
  local d=$1 t=$2 s=$SECONDS
  shift 2
  docker build "$@" --build-arg DKID=999 --build-arg GID=1000 --build-arg GNAME=dev \
    --build-arg UID=1000 --build-arg UNAME=dev --secret id=GITHUB_TOKEN,env=GITHUB_TOKEN \
    --progress plain --tag "$t" "$d" > "/tmp/$t.log" 2>&1 || { tail -50 "/tmp/$t.log"; exit 1; }
  echo "TIME $t $((SECONDS - s))"
  docker inspect "$t" --format '{{range .RootFS.Layers}}{{slice . 7 15}} {{end}}'
  # nvimのプラグインの取得時刻で、イメージの中身がいつ作られたかを見る
  docker run --rm "$t" bash -c 'date -u +%T; stat -c "%z %n" ~/.local/share/nvim/lazy/catppuccin; ls ~/.local/share/nvim/lazy/*/.git/objects/pack/*.pack | sha256sum'
}
git worktree add /tmp/main origin/main
docker builder prune -af > /dev/null
echo "== main (--no-cache-filter mise)"
for i in 1 2 3; do b /tmp/main "main$i" --no-cache-filter mise; done
echo "== new (MISE_REFRESH)"
for i in 1 2 3; do b . "new$i" --build-arg "MISE_REFRESH=$i"; done
grep -A1 -E 'COPY --link' /tmp/new3.log | grep -E '^#' | cut -c1-90
docker system df
