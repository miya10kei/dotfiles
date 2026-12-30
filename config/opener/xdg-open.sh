#!/usr/bin/env bash
# コンテナの中で開いたURLを、手元のPCのopener（受け手）へ送り、手元のブラウザで開く
# ~/.local/bin/xdg-open として配置する。手順はREADMEの「手元のブラウザで開く」
set -eu

# config.yaml・opener.ps1・READMEのssh_configと同じ値にする
port=14714

url="${1:-}"
# 受け手のopenerはURLの種類を確かめずに開くため、http・https以外（file: やオプションに見える文字列）は送らない
if [[ $# -ne 1 || ! $url =~ ^https?://[^[:space:][:cntrl:]]+$ ]]; then
    echo "usage: xdg-open <http(s) URL>" >&2
    exit 1
fi

# 127.0.0.1 はSSH元（RemoteForward）、host.docker.internal はコンテナを動かしている手元のPC
for host in 127.0.0.1 host.docker.internal; do
    # 終了コード: 0 送った、1 受け手がエラーを返した、それ以外 つながらない（timeoutの124を含む）
    status=0
    # shellcheck disable=SC2016 # 引数は内側のbashで展開する
    timeout 6 bash -c '
        { exec 3<> "/dev/tcp/$1/$2"; } 2> /dev/null || exit 2
        printf "%s\n" "$3" >&3 || exit 2
        # openerは成功すると何も返さずに切断し、失敗するとエラーの内容を返す。SSHの先でopenerが止まっていると、読む前に切断される（catが1で終わる）
        reply=$(timeout 3 cat <&3 2> /dev/null) || [ $? -eq 124 ] || exit 2
        [ -z "$reply" ] || { printf "%s\n" "$reply" >&2; exit 1; }
    ' _ "$host" "$port" "$url" || status=$?
    [[ $status -gt 1 ]] || exit "$status"
done

echo "xdg-open: cannot reach the opener on your PC (port $port). Open this URL yourself: $url" >&2
exit 1
