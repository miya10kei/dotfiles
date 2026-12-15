#!/usr/bin/env bash
# config/claude/hooks/ciel-log-state.sh の Stop 時の report.json 出力のテスト
# 実行: bash tests/ciel-log-state.test.sh
set -u

HOOK="$(cd "$(dirname "${BASH_SOURCE[0]}")/../config/claude/hooks" && pwd)/ciel-log-state.sh"
workdir=$(mktemp -d)
trap 'rm -rf "$workdir"' EXIT
failed=0

fail() {
  echo "FAIL: $1"
  failed=1
}

# run_hook <case名> <CIEL_TASK> <入力JSON>。ログ先は case ごとに作り直す
run_hook() {
  logdir="$workdir/$1"
  rm -rf "$logdir"
  printf '%s' "$3" | CIEL_TASK="$2" CIEL_LOG_DIR="$logdir" bash "$HOOK"
  rc=$?
  [ "$rc" -eq 0 ] || fail "$1: exit $rc"
}

assert_report() { # <case名> <期待message>
  local f="$workdir/$1/ciel-a.report.json"
  [ -f "$f" ] || { fail "$1: report.json がない"; return; }
  [ "$(jq -r .message "$f")" = "$2" ] || fail "$1: message が違う"
  [ "$(jq -r .task "$f")" = "ciel-a" ] || fail "$1: task が違う"
  jq -r .ts "$f" | grep -Eq '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:]{8}[+-][0-9]{2}:[0-9]{2}$' || fail "$1: ts の形が違う"
  compgen -G "$workdir/$1/*tmp*" >/dev/null && fail "$1: 一時ファイルが残った"
}

assert_no_report() {
  [ -e "$workdir/$1/ciel-a.report.json" ] && fail "$1: report.json を書くべきでない"
  ls "$workdir/$1"/*.report.json >/dev/null 2>&1 && fail "$1: 別名の report.json がある"
}

assert_log_idle() {
  [ "$(tail -n 1 "$workdir/$1/ciel-a.jsonl" | jq -r .event)" = idle ] || fail "$1: idle の行がない"
}

run_hook empty ciel-a '{"hook_event_name":"Stop","background_tasks":[],"last_assistant_message":"done"}'
assert_report empty "done"
assert_log_idle empty

run_hook nokey ciel-a '{"hook_event_name":"Stop","last_assistant_message":"done2"}'
assert_report nokey done2

run_hook null ciel-a '{"hook_event_name":"Stop","background_tasks":null,"last_assistant_message":"n"}'
assert_report null n

run_hook busy ciel-a '{"hook_event_name":"Stop","background_tasks":[{"id":"x"}],"last_assistant_message":"wait"}'
assert_no_report busy
assert_log_idle busy

run_hook cron ciel-a '{"hook_event_name":"Stop","background_tasks":[],"session_crons":[{"id":"c"}],"last_assistant_message":"wake"}'
assert_no_report cron
assert_log_idle cron

run_hook cronempty ciel-a '{"hook_event_name":"Stop","background_tasks":[],"session_crons":[],"last_assistant_message":"fin"}'
assert_report cronempty fin

run_hook cronnull ciel-a '{"hook_event_name":"Stop","session_crons":null,"last_assistant_message":"fin2"}'
assert_report cronnull fin2

run_hook nomsg ciel-a '{"hook_event_name":"Stop","background_tasks":[]}'
assert_report nomsg ""

run_hook quote ciel-a '{"hook_event_name":"Stop","last_assistant_message":"a \"b\"\n日本語"}'
assert_report quote $'a "b"\n日本語'

run_hook notask "" '{"hook_event_name":"Stop","background_tasks":[]}'
[ -e "$workdir/notask" ] && fail "notask: 何か書いた"

run_hook badname "Bad/../x" '{"hook_event_name":"Stop","background_tasks":[]}'
[ -e "$workdir/badname" ] && fail "badname: 何か書いた"

# 調査用の stop-input.jsonl（原因がわかったら、ciel-log-state.sh の関数と一緒に消す）
SECRET='SECRET-BODY-xyz'
assert_shape() { # <case名> <jq式>。stop-input.jsonl の1行目が式を満たす
  local f="$workdir/$1/ciel-a.stop-input.jsonl"
  [ -f "$f" ] || { fail "$1: stop-input.jsonl がない"; return; }
  [ "$(wc -l <"$f")" -eq 1 ] || fail "$1: 行数が1でない"
  [ "$(head -n 1 "$f" | jq -r "$2")" = true ] || fail "$1: 形が違う: $(cat "$f")"
  grep -q "$SECRET" "$f" && fail "$1: 本文が入った"
}

run_hook shape_nokey ciel-a '{"hook_event_name":"Stop","last_assistant_message":"'$SECRET'"}'
assert_shape shape_nokey '(.background_tasks.present == false) and (.session_crons.present == false) and (.keys == ["hook_event_name","last_assistant_message"])'
assert_report shape_nokey "$SECRET"

run_hook shape_empty ciel-a '{"hook_event_name":"Stop","background_tasks":[],"session_crons":null,"last_assistant_message":"'$SECRET'"}'
assert_shape shape_empty '(.background_tasks | .present and .type == "array" and .length == 0 and .items == []) and (.session_crons | .present and .type == "null" and .length == null)'

run_hook shape_items ciel-a '{"hook_event_name":"Stop","background_tasks":[{"id":"x","type":"shell","status":"running","command":"'$SECRET'"},"'$SECRET'"],"session_crons":[{"id":"c","prompt":"'$SECRET'"}],"last_assistant_message":"'$SECRET'"}'
assert_shape shape_items '(.background_tasks.length == 2) and (.background_tasks.items == [{"type":"shell","status":"running"},{"type":"string","status":null}]) and (.session_crons.items == [{"type":null,"status":null}])'
assert_no_report shape_items

# Stop 以外では書かない
run_hook shape_start ciel-a '{"hook_event_name":"SessionStart"}'
[ -e "$workdir/shape_start/ciel-a.stop-input.jsonl" ] && fail "shape_start: Stop 以外で書いた"

# 書けなくても exit 0 で、report.json は今までどおり書く
logdir="$workdir/shape_ro"
mkdir -p "$logdir/ciel-a.stop-input.jsonl"
printf '%s' '{"hook_event_name":"Stop","last_assistant_message":"ro"}' | CIEL_TASK=ciel-a CIEL_LOG_DIR="$logdir" bash "$HOOK" || fail "shape_ro: exit が0でない"
assert_report shape_ro ro

# CIEL_LOG_DIR 未設定: 何も書かず exit 0
(cd "$workdir" && printf '%s' '{"hook_event_name":"Stop"}' | env -u CIEL_LOG_DIR CIEL_TASK=ciel-a bash "$HOOK") || fail "nologdir: exit が0でない"
compgen -G "$workdir/*.report.json" >/dev/null && fail "nologdir: report.json を書いた"

# jq なし: 何も書かず exit 0（PATH を jq のない一時ディレクトリだけにする）
mkdir -p "$workdir/nojq-bin"
for c in sh cat date sed mkdir tail mv rm dirname; do
  p=$(command -v "$c") && ln -sf "$p" "$workdir/nojq-bin/$c"
done
logdir="$workdir/nojq"
printf '%s' '{"hook_event_name":"Stop"}' | PATH="$workdir/nojq-bin" CIEL_TASK=ciel-a CIEL_LOG_DIR="$logdir" /bin/sh "$HOOK" || fail "nojq: exit が0でない"
[ -e "$logdir" ] && fail "nojq: 何か書いた"

run_hook other ciel-a '{"hook_event_name":"UserPromptSubmit","background_tasks":[]}'
assert_no_report other

run_hook broken ciel-a 'not json'
assert_no_report broken

# 上書き: 2回目の Stop で内容が置き換わる
logdir="$workdir/over"; rm -rf "$logdir"
for m in first second; do
  printf '{"hook_event_name":"Stop","last_assistant_message":"%s"}' "$m" | CIEL_TASK=ciel-a CIEL_LOG_DIR="$logdir" bash "$HOOK"
done
[ "$(jq -r .message "$logdir/ciel-a.report.json")" = second ] || fail "over: 上書きされない"

[ "$failed" -eq 0 ] && echo "ok"
exit "$failed"
