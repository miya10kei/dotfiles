function alias_if_exists() {
    key=$1
    alias_cmd=$2
    cmd=$3
    alternative_cmd=$4

    if [[ -z "$cmd" ]]; then
        alias $key="$alias_cmd"
    elif eval "type $cmd" > /dev/null 2>&1; then
        alias $key="$alias_cmd"
    elif [[ -n "$alternative_cmd" ]]; then
        alias $key="$alternative_cmd"
    fi
}

# ディレクトリ直下のサブディレクトリ名を返す（symlinkのディレクトリも含める）
function _list_subdirs() {
  print -rl -- "$1"/*(ND-/:t)
}

function _fzf_change_directory() {
  selected=$(eval $1 | fzf)
  if [ -n "$selected" ]; then
    base_dir=$(eval $2)
    cd "$base_dir/$selected"
  fi
}

function pysw(){
  selected=$(mise ls python --installed | awk 'NR>1 {print $2}' | fzf)
  if [ -n "$selected" ]; then
    mise use -g python@$selected
  fi
}

function mtask() {
  local selected
  selected=$(mise task ls --no-header 2>/dev/null | fzf \
    --header="mise task" \
    --preview="mise task info {1} 2>/dev/null")
  if [ -n "$selected" ]; then
    local task_name=$(echo "$selected" | awk '{print $1}')
    mise task run "$task_name"
  fi
}

# MCPの設定はdotfilesの mcp.json を --mcp-config で渡す。会社用の設定（git管理外）があれば追加で渡す
# remote-control は、サブコマンドより前のオプションを受け付けず起動を拒否するので付けない
# （remote-control のセッションでMCPが要るリポジトリは、プロジェクトの .mcp.json で渡す）
if (( $+commands[claude] )); then
    unalias claude 2>/dev/null
    function claude() {
        if [[ $1 == remote-control ]]; then
            command claude "$@"
            return
        fi
        local -a args=(--mcp-config="$HOME/.config/claude/mcp.json")
        [[ -f $HOME/.config/claude/settings.work.json ]] && args+=(--settings="$HOME/.config/claude/settings.work.json")
        [[ -f $HOME/.config/claude/mcp.work.json ]] && args+=(--mcp-config="$HOME/.config/claude/mcp.work.json")
        command claude "${args[@]}" "$@"
    }
fi

function quit() {
    if builtin command -v gpgconf > /dev/null 2>&1; then
        gpgconf --kill gpg-agent
    fi
    exit
}

alias_if_exists 'cdc'       '_fzf_change_directory "_list_subdirs $HOME/.config" "echo $HOME/.config"'
alias_if_exists 'cdf'       'cd $(find . -name "*" -type d | fzf)' 'fzf'
alias_if_exists 'cdg'       '_fzf_change_directory "ghq list" "ghq root"' 'ghq'
alias_if_exists 'cdot'      'cd $HOME/.dotfiles'
alias_if_exists 'cdr'       'cd -'
alias_if_exists 'cdw'       '_fzf_change_directory "_list_subdirs $HOME/dev/workspaces" "echo $HOME/dev/workspaces"'
alias_if_exists 'dk'        'docker'          'docker'
alias_if_exists 'g'         'git'             'git'
alias_if_exists 'll'        'eza -al --group-directories-first' 'eza' 'ls -la'
alias_if_exists 'ls'        'eza -a --group-directories-first'  'eza' 'ls -a'
alias_if_exists 'q'         'quit'
alias_if_exists 'rm'        'rm -i'
alias_if_exists 'rr'        'rm -ir'
alias_if_exists 'rrf'       'rm -fr'
alias_if_exists 'tf'        'terraform'
alias_if_exists 'u'         'cd ../'
alias_if_exists 'uu'        'cd ../../'
alias_if_exists 'uuu'       'cd ../../../'
alias_if_exists 'uuuu'      'cd ../../../../'
alias_if_exists 'v'         'nvim'            'nvim' 'vim'
alias_if_exists 'vim'       'nvim'            'nvim'
alias_if_exists 'epochtime' 'date +%s'
alias_if_exists 'dive-mine' 'ssh miya10kei@192.168.1.216'

for _twilio_env in dev prod; do
    alias_if_exists "twilio-${_twilio_env}-ro" "TWILIO_ACCOUNT_SID=\"\$(pass show twilio/${_twilio_env}/account-sid | head -n1)\" TWILIO_API_KEY=\"\$(pass show twilio/${_twilio_env}/api-key | head -n1)\" TWILIO_API_SECRET=\"\$(pass show twilio/${_twilio_env}/api-secret | head -n1)\" twilio" 'twilio'
done
unset _twilio_env

# pbcopyがないコンテナ内でも、OSC52でターミナル経由のクリップボードへコピーできるようにする
if ! (( $+commands[pbcopy] )); then
    function pbcopy() {
        printf '\e]52;c;%s\a' "$(base64 | tr -d '\n')" > /dev/tty
    }
fi
