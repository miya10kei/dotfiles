#!/usr/bin/env bash
# rtk-hook-version: 3
# RTK Claude Code hook — rewrites commands to use rtk for token savings.
# Requires: rtk >= 0.23.0, jq
#
# This is a thin delegating hook: all rewrite logic lives in `rtk rewrite`,
# which is the single source of truth (src/discover/registry.rs).
# To add or change rewrite rules, edit the Rust registry — not this file.
#
# Exit code protocol for `rtk rewrite`:
#   0 + stdout  Rewrite found, no deny/ask rule matched → auto-allow
#   1           No RTK equivalent → pass through unchanged
#   2           Deny rule matched → pass through (Claude Code native deny handles it)
#   3 + stdout  Ask rule matched → rewrite but let Claude Code prompt the user

# 検証用コマンド（lint・型検査・テスト・フォーマット確認）かを判定する。
# rtk が出力を要約・書き換えると、無関係な失敗が混ざったり結果を読み違えたりするため、素通しにする。
# `cd … &&` や環境変数の前置き、`&&` `||` `;` `|` でつないだ複合コマンドは、区切った各部分を調べ、1つでも該当すれば真とする。
is_verification_command() {
  local cmd="$1" segment
  while IFS= read -r segment; do
    segment="${segment#"${segment%%[![:space:]]*}"}"
    while [[ "$segment" =~ ^[A-Za-z_][A-Za-z0-9_]*=[^[:space:]]*[[:space:]]+ ]]; do
      segment="${segment#"${BASH_REMATCH[0]}"}"
    done
    if _is_verification_segment "$segment"; then
      return 0
    fi
  done < <(printf '%s\n' "$cmd" | sed -E 's/&&|\|\||;|\|/\n/g')
  return 1
}

_is_verification_segment() {
  local seg="$1"
  local runner='(npx|bunx|pnpm exec|pnpm dlx|yarn dlx|yarn)'
  local script='(lint|format:check|typecheck|type-check|test)(:[^[:space:]]+)?'
  local tool='(jest|vitest|tsc|eslint)'
  case "$seg" in
    "") return 1 ;;
  esac
  [[ "$seg" =~ ^(npm|pnpm|yarn|bun)[[:space:]]+(run[[:space:]]+)?${script}([[:space:]]|$) ]] && return 0
  [[ "$seg" =~ ^(${runner}[[:space:]]+)?expo[[:space:]]+lint([[:space:]]|$) ]] && return 0
  [[ "$seg" =~ ^(${runner}[[:space:]]+)?${tool}([[:space:]]|$) ]] && return 0
  [[ "$seg" =~ ^(${runner}[[:space:]]+)?prettier[[:space:]]+.*(--check|-c)([[:space:]]|$) ]] && return 0
  [[ "$seg" =~ ^(\./|[^[:space:]]*/)?gradlew(\.bat)?[[:space:]]+(.*[[:space:]])?([^[:space:]]*:)?(test[A-Za-z]*|check)([[:space:]]|$) ]] && return 0
  return 1
}

# source されたときは関数の定義だけで戻る（テスト用）
if [[ "${BASH_SOURCE[0]}" != "$0" ]]; then
  return 0
fi

if ! command -v jq &>/dev/null; then
  echo "[rtk] WARNING: jq is not installed. Hook cannot rewrite commands. Install jq: https://jqlang.github.io/jq/download/" >&2
  exit 0
fi

if ! command -v rtk &>/dev/null; then
  echo "[rtk] WARNING: rtk is not installed or not in PATH. Hook cannot rewrite commands. Install: https://github.com/rtk-ai/rtk#installation" >&2
  exit 0
fi

# Version guard: rtk rewrite was added in 0.23.0.
# Older binaries: warn once and exit cleanly (no silent failure).
RTK_VERSION=$(rtk --version 2>/dev/null | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1)
if [ -n "$RTK_VERSION" ]; then
  MAJOR=$(echo "$RTK_VERSION" | cut -d. -f1)
  MINOR=$(echo "$RTK_VERSION" | cut -d. -f2)
  # Require >= 0.23.0
  if [ "$MAJOR" -eq 0 ] && [ "$MINOR" -lt 23 ]; then
    echo "[rtk] WARNING: rtk $RTK_VERSION is too old (need >= 0.23.0). Upgrade: cargo install rtk" >&2
    exit 0
  fi
fi

INPUT=$(cat)
CMD=$(echo "$INPUT" | jq -r '.tool_input.command // empty')

if [ -z "$CMD" ]; then
  exit 0
fi

# 検証用コマンドは書き換えない
if is_verification_command "$CMD"; then
  exit 0
fi

# Delegate all rewrite + permission logic to the Rust binary.
REWRITTEN=$(rtk rewrite "$CMD" 2>/dev/null)
EXIT_CODE=$?

case $EXIT_CODE in
  0)
    # Rewrite found, no permission rules matched — safe to auto-allow.
    # If the output is identical, the command was already using RTK.
    [ "$CMD" = "$REWRITTEN" ] && exit 0
    ;;
  1)
    # No RTK equivalent — pass through unchanged.
    exit 0
    ;;
  2)
    # Deny rule matched — let Claude Code's native deny rule handle it.
    exit 0
    ;;
  3)
    # Ask rule matched — rewrite the command but do NOT auto-allow so that
    # Claude Code prompts the user for confirmation.
    ;;
  *)
    exit 0
    ;;
esac

ORIGINAL_INPUT=$(echo "$INPUT" | jq -c '.tool_input')
UPDATED_INPUT=$(echo "$ORIGINAL_INPUT" | jq --arg cmd "$REWRITTEN" '.command = $cmd')

if [ "$EXIT_CODE" -eq 3 ]; then
  # Ask: rewrite the command, omit permissionDecision so Claude Code prompts.
  jq -n \
    --argjson updated "$UPDATED_INPUT" \
    '{
      "hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "updatedInput": $updated
      }
    }'
else
  # Allow: rewrite the command and auto-allow.
  jq -n \
    --argjson updated "$UPDATED_INPUT" \
    '{
      "hookSpecificOutput": {
        "hookEventName": "PreToolUse",
        "permissionDecision": "allow",
        "permissionDecisionReason": "RTK auto-rewrite",
        "updatedInput": $updated
      }
    }'
fi
