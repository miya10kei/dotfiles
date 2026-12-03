#!/usr/bin/env bash
# herdrのタブ行右端に出す、メモリ使用率を1行で出す
# /proc/meminfo の MemAvailable から求める。ない環境（macOSなど）では "-" を出す
set -u

awk '
/^MemTotal:/ {total = $2}
/^MemAvailable:/ {avail = $2}
END {
    if (total > 0 && avail != "") printf "MEM %d%%\n", (total - avail) * 100 / total; else print "MEM -"
}' /proc/meminfo 2>/dev/null || echo "MEM -"
