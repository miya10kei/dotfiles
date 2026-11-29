export DOCKER_CONFIG="$HOME/.config/docker"

if [[ -S "$HOME/.rd/docker.sock" ]]; then
  export DOCKER_HOST="unix://$HOME/.rd/docker.sock"
fi

if builtin command -v docker > /dev/null 2>&1; then

  function exec_docker_command() {
    cmd=$1
    echo -e "\e[32m\$$cmd\e[m"
    print -s $cmd
    eval $cmd
  }

  function dk-images-rm() {
    local image_ids=$(docker images --filter "dangling=false" --format "{{.Repository}}:{{.Tag}}\t{{.ID}}\t{{.Size}}" | column -t | sort | fzf -m | awk '{print $2}' | tr '\n' ' ')

    if [ -z "$image_ids" ]; then
      return
    fi

    exec_docker_command "docker image rm -f $image_ids"
  }

  function launch_dev_env() {
      local tag="${1:-latest}"
      name="dev-env"
      uname=$(id -un)

      # bindのsourceが無いとdocker runが失敗するため、EASの認証情報を置く~/.expoを先に作る。
      # 作れないときは既存のdev-envを消さずに止める
      mkdir -p -m 700 "${HOME}/.expo" || return 1

      if [ -n "$(docker container ls -q -f name=$name)" ]; then
          docker rm --force dev-env
      fi

      opts=(
          "--detach"
          "--interactive"
          "--mount type=bind,source=${HOME}/.dotfiles,target=/home/${uname}/.dotfiles"
          "--mount type=bind,source=${HOME}/.expo,target=/home/${uname}/.expo"
          "--mount type=bind,source=${HOME}/.ssh,target=/home/${uname}/.ssh"
          "--mount type=bind,source=${HOME}/dev,target=/home/${uname}/dev"
          "--mount type=bind,source=/var/run/docker.sock,target=/var/run/docker.sock"
          "--name=dev-env"
          "--net=host"
          "--restart=always"
          "--tty"
      )

      # Androidエミュレータ用。KVMの無いホストでも起動できるよう、/dev/kvmがあるときだけ渡す
      if [[ -c /dev/kvm ]] && zmodload -F zsh/stat b:zstat; then
          local kvm_gid
          kvm_gid=$(zstat +gid /dev/kvm 2> /dev/null)
          if [[ -n "$kvm_gid" ]]; then
              opts+=(
                  "--device=/dev/kvm"
                  "--group-add=$kvm_gid"
              )
          fi
      fi

      case "$OSTYPE" in
          darwin*)
              opts+=(
                  "--mount type=bind,source=${HOME}/.config/pulse,target=/home/${uname}/.config/pulse"
                  "--mount type=bind,source=${HOME}/Documents,target=/home/${uname}/Documents"
                  "--mount type=bind,source=${HOME}/Google\ Drive,target=/home/${uname}/Google\ Drive"
              )
              ;;
      esac
      cmd="docker run $opts miya10kei/devenv:$tag"
      echo $cmd
      eval $cmd

      # 作り直しで不要になった旧イメージを消し、Rancher DesktopのVMディスクの空きをホストに返す
      # （build-dev-envのfstrim時点では旧コンテナが旧イメージを使っているため、ここで回収する）
      docker image prune --force
      if (( $+commands[rdctl] )); then
          rdctl shell sudo fstrim -v /mnt/data
      fi
  }

  function attach_dev_env() {
      # コンテナに terminfo が無い TERM (例 xterm-ghostty) はそのまま渡すと端末エラーになるため既知値へ正規化する
      local term="${TERM:-xterm-256color}"
      case "$term" in
          xterm-ghostty) term="xterm-256color" ;;
      esac
      docker exec \
          --tty \
          --interactive \
          --env TERM="$term" \
          dev-env \
          /usr/bin/zsh
  }

  function terminate_dev_env() {
      docker stop dev-env
  }

  alias lde='launch_dev_env'
  alias ade='attach_dev_env'
  alias tde='terminate_dev_env'
  alias dki="docker inspect \$(docker ps --format '{{.ID}}\t{{.Names}}\t{{.Image}}' | column -t -s $'\t' | fzf | awk '{print(\$1)}')"
fi
