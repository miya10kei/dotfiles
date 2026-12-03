#!/usr/bin/env bash
# herdrのタブ行右端に出す、CPU使用率を1行で出す
# /proc/stat を1秒空けて2回読み、差分から求める。/proc/stat がない環境（macOSなど）では "-" を出す
set -u

read_cpu() {
    awk '/^cpu / {idle = $5 + $6; total = 0; for (i = 2; i <= NF; i++) total += $i; print idle, total}' /proc/stat 2>/dev/null
}

first=$(read_cpu)
if [ -z "$first" ]; then
    echo "CPU -"
    exit 0
fi
sleep 1
second=$(read_cpu)

echo "$first $second" | awk '{
    dt = $4 - $2; di = $3 - $1
    if (dt > 0) printf "CPU %d%%\n", (dt - di) * 100 / dt; else print "CPU -"
}'
