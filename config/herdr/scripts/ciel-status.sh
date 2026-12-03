#!/usr/bin/env bash
# herdrのタブ行右端に出す、cielの状態（配下の数・お返事待ちの数）を1行で出す
# 使い方: ciel-status minions|pending
# ファイルがない・壊れているときは "-" を出す。herdrは失敗すると表示を消すので、常に0で終わる
set -u

state_dir="${CIEL_STATE_DIR:-$HOME/dev/ghq/github.com/miya10kei/ciel/state}"

count() {
    local file="$1" filter="$2" n
    n=$(jq -er "$filter" "$file" 2>/dev/null) || n="-"
    printf '%s' "$n"
}

case "${1:-}" in
minions)
    printf '配下 %s\n' "$(count "$state_dir/ledger.json" \
        'if type != "array" then error("not array") else . end | [.[] | select((.status != "完了" and .status != "中断") and ((.minion // "") | endswith("-review") | not))] | length')"
    ;;
pending)
    printf 'お返事待ち %s\n' "$(count "$state_dir/pending.json" 'if type == "array" then length else error("not array") end')"
    ;;
*)
    echo "usage: ciel-status.sh minions|pending" >&2
    ;;
esac
exit 0
