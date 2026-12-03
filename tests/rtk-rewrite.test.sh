#!/usr/bin/env bash
# config/claude/hooks/rtk-rewrite.sh の is_verification_command のテスト
# 実行: bash tests/rtk-rewrite.test.sh
set -u

# shellcheck disable=SC1091
source "$(dirname "${BASH_SOURCE[0]}")/../config/claude/hooks/rtk-rewrite.sh"

failed=0

assert_excluded() {
  is_verification_command "$1" || { echo "FAIL (除外されるべき): $1"; failed=1; }
}

assert_rewritable() {
  ! is_verification_command "$1" || { echo "FAIL (除外されないべき): $1"; failed=1; }
}

for cmd in \
  'npm run lint' 'npm run lint:deps' 'npm run format:check' 'npm run typecheck' 'npm run test' \
  'npm test' 'npm run test:unit -- --watch=false' 'pnpm run lint' 'yarn lint' 'bun run typecheck' \
  'npx expo lint' 'npx jest' 'npx jest src/a.test.ts' 'npx tsc --noEmit' 'tsc -p .' 'eslint .' 'npx eslint src' \
  'prettier --check .' 'npx prettier --check src' 'vitest run' \
  './gradlew test' 'gradlew test' './gradlew :app:testDebugUnitTest' './gradlew --console=plain check' \
  'cd app && npm run lint' 'cd app; npx tsc --noEmit' 'CI=1 npm run lint' 'cd app && CI=1 NODE_ENV=test npx jest' \
  'git status && npm run lint' 'npm run lint | tail -20' 'npm run lint || true'; do
  assert_excluded "$cmd"
done

for cmd in \
  'git status' 'ls -la' 'cat package.json' 'npm install' 'npm run build' 'npm run dev' 'npm run linting' \
  'npx expo start' 'prettier --write .' 'npx prettier src' './gradlew build' './gradlew assembleDebug' \
  'echo "npm run lint"' 'grep -r jest src' 'cd app && git diff' 'LINT=1 git log' ''; do
  assert_rewritable "$cmd"
done

[ "$failed" -eq 0 ] && echo "ok"
exit "$failed"
