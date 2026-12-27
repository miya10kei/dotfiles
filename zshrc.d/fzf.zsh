FZF_COLOR="bg+:#313244,bg:#1E1E2E,spinner:#F5E0DC,hl:#F38BA8,fg:#CDD6F4,header:#F38BA8,info:#CBA6F7,pointer:#F5E0DC,marker:#B4BEFE,fg+:#CDD6F4,prompt:#CBA6F7,hl+:#F38BA8,selected-bg:#45475A,border:#6C7086,label:#CDD6F4"

export FZF_DEFAULT_OPTS="--color=$FZF_COLOR --layout=reverse --info=inline --preview-window='down,50%,wrap'"

FZF_CTRL_T_PREVIEW="bat --color=always --style=numbers --theme=ansi {}"
export FZF_CTRL_T_OPTS="--preview=\"$FZF_CTRL_T_PREVIEW\""

FZF_CTRL_R_PREVIEW="echo {} | awk '{ print substr(\$0, index(\$0,\$2)) }' | bat --color=always --language=sh --style=plain --theme=ansi"
export FZF_CTRL_R_OPTS="--preview=\"$FZF_CTRL_R_PREVIEW\""

# キーバインド（Ctrl-T / Ctrl-R / Alt-C）と補完（**<Tab>）は fzf 本体が出力する（fzf 0.48以降）
if fzf_zsh=$(fzf --zsh 2>/dev/null); then
  eval "$fzf_zsh"
fi
unset fzf_zsh
bindkey "ç" fzf-cd-widget
