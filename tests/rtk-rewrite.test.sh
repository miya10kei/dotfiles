#!/usr/bin/env bash
# config/claude/hooks/rtk-rewrite.sh のテスト
#   - is_verification_command の判定
#   - hook 本体の配線（stub の rtk を PATH に置いて、実際に JSON を流す）
# 実行: bash tests/rtk-rewrite.test.sh
# RTK_HOOK で対象のhookを差し替えられる（変異テスト用）
set -u

HOOK="${RTK_HOOK:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../config/claude/hooks" && pwd)/rtk-rewrite.sh}"
# shellcheck disable=SC1090
source "$HOOK"

failed=0
workdir=$(mktemp -d)
trap 'rm -rf "$workdir"' EXIT

fail() {
  echo "FAIL: $1"
  failed=1
}

assert_excluded() {
  is_verification_command "$1" || fail "除外されるべき: $1"
}

assert_rewritable() {
  ! is_verification_command "$1" || fail "除外されないべき: $1"
}

run_hook() {
  jq -n --arg c "$1" '{tool_input: {command: $c}}' | PATH="$workdir/bin:$PATH" bash "$HOOK"
}

setup_stub_rtk() {
  mkdir -p "$workdir/bin"
  cat >"$workdir/bin/rtk" <<'STUB'
#!/usr/bin/env bash
case "$1" in
  --version) echo "rtk 1.2.0" ;;
  rewrite)
    echo "$2" >>"$RTK_STUB_LOG"
    echo "rtk $2"
    ;;
esac
STUB
  chmod +x "$workdir/bin/rtk"
}

test_classification() {
  local cmd
  for cmd in \
    'npm run lint' 'npm run lint:deps' 'npm run format:check' 'npm run typecheck' 'npm run test' 'npm run e2e' \
    'npm test' 'npm run test:unit -- --watch=false' 'pnpm run lint' 'pnpm test' 'yarn lint' 'bun run typecheck' \
    'npx expo lint' 'npx jest' 'npx jest src/a.test.ts' 'npx tsc --noEmit' 'tsc -p .' 'eslint .' 'npx eslint src' \
    'vitest run' 'pnpm vitest' 'pnpm tsc --noEmit' 'pnpm jest' 'pnpm exec vitest' 'pnpm eslint .' \
    'prettier --check .' 'npx prettier --check src' 'prettier -l .' 'prettier --list-different src' 'prettier . --check' \
    './gradlew test' 'gradlew test' './gradlew :app:testDebugUnitTest' './gradlew --console=plain check' \
    './gradlew connectedAndroidTest' './gradlew lint' './gradlew ktlintCheck' './gradlew detekt' './gradlew :app:lintDebug' \
    'npx --yes jest' 'npx -y vitest' 'npx -y prettier --check .' 'npx --yes expo lint' 'pnpm exec -- tsc' 'npm exec jest' 'npm exec -- eslint .' 'npm exec --yes vitest' \
    'ruff check .' 'ruff check --fix src' 'uv run ruff check' 'mypy src' 'uv run mypy .' 'python -m mypy' \
    'pytest' 'pytest -q tests/' 'uv run pytest' 'python -m pytest' 'python3 -m pytest -x' 'cargo test' 'cargo test --release' \
    'go test ./...' 'npx playwright test' 'playwright test' \
    'cd app && npm run lint' 'cd app; npx tsc --noEmit' 'CI=1 npm run lint' 'cd app && CI=1 NODE_ENV=test npx jest' \
    'env CI=1 npm run lint' 'env CI=1 NODE_ENV=test npx jest' 'FOO="a b" npm run lint' "FOO='a b' npm run lint" \
    'env FOO="a b" BAR=1 npx tsc' \
    '(cd app && npm run lint)' '(npm run lint)' '(CI=1 npx jest) && git status' '(cd app && npm run lint) && git status' 'git status || npm run lint' \
    'git status && npm run lint' 'npm run lint | tail -20' 'npm run lint || true' 'npm run lint 2>&1' \
    $'cd app\nnpm run lint' 'git status & npm run lint' './gradlew build -x test'; do
    assert_excluded "$cmd"
  done

  for cmd in \
    'git status' 'ls -la' 'cat package.json' 'npm install' 'npm run build' 'npm run dev' 'npm run linting' \
    'npx expo start' 'prettier --write .' 'npx prettier src' './gradlew build' './gradlew assembleDebug' \
    'echo "npm run lint"' 'grep -r jest src' 'cd app && git diff' 'LINT=1 git log' 'env FOO=1 git log' \
    'FOO="npm run lint" git status' 'cargo build' 'go build ./...' 'pnpm install' 'pnpm dev' 'pnpm run build' \
    'ruff format .' 'npx -y create-react-app x' 'npm exec create-x' 'pip install mypy' 'python script.py' 'uv run main.py' 'npx playwright install' 'git log --oneline | head' ''; do
    assert_rewritable "$cmd"
  done
}

test_hook_passes_verification_through() {
  local cmd out status
  for cmd in 'npm run lint' 'cd app && CI=1 npx jest' 'git status || npm run lint'; do
    : >"$workdir/rtk.log"
    out=$(RTK_STUB_LOG="$workdir/rtk.log" run_hook "$cmd")
    status=$?
    [ "$status" -eq 0 ] || fail "hookの終了コードが0でない($status): $cmd"
    [ -z "$out" ] || fail "stdoutが空でない: $cmd => $out"
    [ ! -s "$workdir/rtk.log" ] || fail "rtk rewriteが呼ばれた: $cmd"
  done
}

test_hook_rewrites_other_commands() {
  local out expected
  : >"$workdir/rtk.log"
  out=$(RTK_STUB_LOG="$workdir/rtk.log" run_hook 'git status')
  expected='{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow","permissionDecisionReason":"RTK auto-rewrite","updatedInput":{"command":"rtk git status"}}}'
  [ "$(jq -c . <<<"$out")" = "$expected" ] || fail "書き換え結果が想定と違う: $out"
  [ "$(cat "$workdir/rtk.log")" = "git status" ] || fail "rtk rewriteの引数が想定と違う"
}

setup_stub_rtk
test_classification
test_hook_passes_verification_through
test_hook_rewrites_other_commands

[ "$failed" -eq 0 ] && echo "ok"
exit "$failed"
