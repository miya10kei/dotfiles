# コマンドが出力する初期化スクリプトを ~/.cache/zsh に保存し、次の起動からはコマンドを実行せずに読み込む
# 使い方: source_cached <名前> <出力に影響するファイル（空白区切り。なければ空）> <コマンド> [引数...]
# コマンドの実体と、渡したファイルのパス・更新時刻・サイズが変わったら作り直す
function source_cached() {
    local _name=$1 _deps=$2
    shift 2
    local _bin=${commands[$1]:A}
    # miseのshimは実体がmise本体で、ツールの版が変わったことを検出できないため、キャッシュしない
    if [[ ${_bin:t} == mise && $1 != mise ]] || ! zmodload -F zsh/stat b:zstat; then
        eval "$("$@")"
        return
    fi

    local _file="$HOME/.cache/zsh/$_name.zsh" _key="# $*" _path _head=
    local -A _stat
    for _path in $_bin ${=_deps}; do
        _stat=()
        zstat -H _stat $_path 2> /dev/null
        _key+=" $_path:$_stat[mtime]:$_stat[size]"
    done

    [[ -r $_file ]] && IFS= read -r _head < "$_file"
    if [[ $_head != "$_key" ]]; then
        local _output
        # 失敗した出力は保存しない
        _output=$("$@") || return
        # 保存できない環境でも、初期化はそのまま行う
        if ! { mkdir -p "${_file:h}" && print -r -- "$_key"$'\n'"$_output" > "$_file.$$" && mv -f "$_file.$$" "$_file"; } 2> /dev/null; then
            eval "$_output"
            return
        fi
    fi
    source "$_file"
}

function main() {
    PROMPT='%~$ '

    if [[ -e /bin/zsh ]]; then
        export SHELL='/bin/zsh'
    else
        export SHELL='/usr/bin/zsh'
    fi
    export GPG_TTY=$(tty)
    export PAID_MCP_VAULT_BACKEND=pass
    export TAKUMI_GUARD_TOKEN=$(pass show takumi-guard/token 2>/dev/null || echo "")
    if [[ -n "$TAKUMI_GUARD_TOKEN" ]]; then
        # UV_DEFAULT_INDEX は uv.toml の [[index]] を exclude-newer（7日制限）ごと置き換えるため使わず、認証情報だけを渡す
        # 変数名の TAKUMI_GUARD は uv.toml の [[index]] の name から決まる
        export UV_INDEX_TAKUMI_GUARD_USERNAME=token
        export UV_INDEX_TAKUMI_GUARD_PASSWORD="$TAKUMI_GUARD_TOKEN"
        export PIP_INDEX_URL="https://token:${TAKUMI_GUARD_TOKEN}@pypi.flatt.tech/simple/"
    fi

    # ------------
    # --- path ---
    # ------------
    # path は PATH と連動する配列。-U で重複を除き、(N-/) で存在するディレクトリだけを先頭に足す
    # main の中で宣言するため、-g を付けて関数ローカルにしない
    typeset -gU path
    path=("$HOME/.rd/bin"(N-/) "$HOME/.local/bin"(N-/) "$HOME/.docker/bin"(N-/) $path)

    # -----------------
    # --- Claude Code -
    # -----------------
    if builtin command -v claude > /dev/null 2>&1; then
        export CLAUDE_CONFIG_DIR="$HOME/.config/claude"
    fi

    # -------------
    # --- herdr ---
    # -------------
    # ~/.config/herdrはbind mount上のdotfilesを指すため、socketはコンテナローカルに置く
    export HERDR_SOCKET_PATH="/tmp/herdr/herdr.sock"

    # -------------
    # --- Node.js -
    # -------------
    export NPM_CONFIG_USERCONFIG="$HOME/.config/npm/.npmrc"

    if builtin command -v taplo > /dev/null 2>&1; then
        export TAPLO_CONFIG="$HOME/.config/taplo/taplo.toml"
    fi

    # ------------------
    # --- pulseaudio ---
    # ------------------
    # コンテナには paplay（pulseaudio-utils）だけを入れ、ホストの PulseAudio サーバーで鳴らす
    if [[ -e /.dockerenv ]]; then
        if builtin command -v paplay > /dev/null 2>&1; then
            export PULSE_SERVER=host.docker.internal
        fi
    elif builtin command -v pulseaudio > /dev/null 2>&1; then
        pulseaudio --check > /dev/null 2>&1 || pulseaudio --load=module-native-protocol-tcp --exit-idle-time=-1 --daemon
    fi

    # -----------------
    # --- in docker ---
    # -----------------
    if [[ -e /.dockerenv ]]; then
        if [[ $$ = 1 ]]; then
            if [[ -e $HOME/.dotfiles/mise.toml ]]; then
                # mise.tomlが未trustだと、activateのフックやdot applyが警告を出すため先にtrustする
                mise trust --quiet $HOME/.dotfiles/mise.toml
                eval "$(mise activate zsh)"
                # 配置はmise.tomlの[dotfiles]と前後のフックで定義している
                mise --cd $HOME/.dotfiles dotfiles apply --yes
                # TODO
                sudo chmod 777 /var/run/docker.sock
            fi
        fi
        # xdg-openは手元のPCのブラウザで開く自作のコマンド（config/opener）。画面のない環境では、aws-cli（Pythonのwebbrowser）はxdg-openを自分で探さないため指定する
        if builtin command -v xdg-open > /dev/null 2>&1; then
            export BROWSER=xdg-open
        fi
    fi


    # ---------------
    # --- history ---
    # ---------------
    export HISTFILE=${HOME}/.zsh_history
    # Ctrl-R などで検索できるのはメモリ上の HISTSIZE 件だけなので、保存件数と揃える
    export HISTSIZE=100000
    export SAVEHIST=100000
    # share_history は追記も行うため inc_append_history は併用しない（zshのドキュメントの指示）
    setopt extended_history
    setopt hist_ignore_all_dups
    setopt hist_ignore_space
    setopt hist_reduce_blanks
    setopt hist_verify
    setopt interactivecomments
    setopt share_history

    # ---------------
    # --- source  ---
    # ---------------
    if [ -e $HOME/.dotfiles/secrets.sh ]; then
        source $HOME/.dotfiles/secrets.sh
    fi

    # --------------
    # --- plugin ---
    # --------------

    if builtin command -v mise > /dev/null 2>&1; then
        export PATH="$HOME/.local/share/mise/shims:$PATH"
        eval "$(mise activate zsh)"
    fi

    # fzf-tab requires compinit to have already run before it is loaded via sheldon
    # 補完の初期化は、.zcompdump が無いか24時間以上古いときだけ再生成し、それ以外は確認を省いて読み込む
    autoload -Uz compinit
    local zcompdump="${ZDOTDIR:-$HOME}/.zcompdump"
    local stale_zcompdump=( "$zcompdump"(N.mh+24) )
    if [[ ! -s "$zcompdump" ]] || (( ${#stale_zcompdump} )); then
        compinit -d "$zcompdump"
        # compinit は補完関数の数が変わらないと .zcompdump を書き直さないため、確認した時刻を残す
        touch "$zcompdump"
    else
        compinit -C -d "$zcompdump"
    fi
    autoload bashcompinit && bashcompinit
    if builtin command -v aws_completer > /dev/null 2>&1; then
        complete -C aws_completer aws
    fi

    # twilio-cli の補完は compdef で直接登録する。Ubuntu は /etc/zsh/zshrc が先に compinit を流して .zcompdump を作るため、fpath に足しても読まれない
    # 公式の zsh_setup は compinit をキャッシュなしでもう一度流し、起動が遅くなるので使わない。キャッシュは `twilio autocomplete --refresh-cache` で作る
    local twilio_completion="$HOME/.twilio-cli/autocomplete/functions/zsh/_twilio"
    if (( $+commands[twilio] )) && [[ -f $twilio_completion ]]; then
        autoload -Uz $twilio_completion
        compdef _twilio twilio
    fi

    if builtin command -v mise > /dev/null 2>&1; then
        source_cached mise-completion '' mise completion zsh
    fi
    if builtin command -v mkccstatus > /dev/null 2>&1; then
        source_cached mkccstatus-completion '' mkccstatus completion zsh
    fi

    if builtin command -v mktop > /dev/null 2>&1; then
        # completion がない版（v0.3.2以前）では、起動のたびにエラーが出るため捨てる
        source_cached mktop-completion '' mktop completion zsh 2> /dev/null
    fi

    if builtin command -v mkgh > /dev/null 2>&1; then
        # 0.4.0より古いmkghにはcompletionがないため、エラーを出さずに読み飛ばす
        source_cached mkgh-completion '' mkgh completion zsh 2> /dev/null
    fi

    if builtin command -v mkjira > /dev/null 2>&1; then
        # 0.3.0より古いmkjiraにはcompletionがないため、エラーを出さずに読み飛ばす
        source_cached mkjira-completion '' mkjira completion zsh 2> /dev/null
    fi

    if builtin command -v sheldon > /dev/null 2>&1; then
        source_cached sheldon "$HOME/.config/sheldon/plugins.toml $HOME/.local/share/sheldon/plugins.lock" sheldon source
    fi

    autoload -Uz add-zsh-hook

    if [[ -e $HOME/.dotfiles/zshrc.d ]]; then
        source $HOME/.dotfiles/zshrc.d/docker.zsh
        source $HOME/.dotfiles/zshrc.d/android.zsh
        source $HOME/.dotfiles/zshrc.d/aliases.zsh

        if builtin command -v aws > /dev/null 2>&1; then
          source $HOME/.dotfiles/zshrc.d/aws.zsh
        fi

        if builtin command -v fzf > /dev/null 2>&1; then
            source $HOME/.dotfiles/zshrc.d/fzf.zsh
        fi

    fi

    if builtin command -v starship > /dev/null 2>&1; then
        source_cached starship '' starship init zsh
    fi

}

if [ "$ZPROFILE_ENABLED" = true ]; then
    zmodload zsh/zprof && zprof
    main
    zprof
else
    main
fi
