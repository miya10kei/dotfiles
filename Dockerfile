# syntax=docker/dockerfile:1
ARG DKID
ARG GID
ARG GNAME
ARG UID
ARG UNAME


# ------------------------------------------------------------------------------------------------------------------------
# builderと最終ステージに共通する設定（aptのミラー、ドキュメントを入れない設定、ユーザー）
FROM ubuntu:26.04 AS base
ARG GID
ARG GNAME
ARG UID
ARG UNAME
SHELL ["/bin/bash", "-o", "pipefail", "-c"]
COPY ./config/dpkg/01_nodoc /etc/dpkg/dpkg.cfg.d/01_nodoc
# docker-cleanはaptのキャッシュを消すため、キャッシュマウントを効かせるよう外す
RUN sed -i -E 's#http://(archive|security)\.ubuntu\.com/ubuntu/#mirror+http://mirrors.ubuntu.com/mirrors.txt#' \
        /etc/apt/sources.list.d/ubuntu.sources \
    && rm -f /etc/apt/apt.conf.d/docker-clean
# ubuntu:23.04以降のイメージにはUID/GID 1000のubuntuユーザーがいるため、ホストのUIDと衝突しないよう消す
# sudoはステージごとにaptで入れるため、ここではsudoersの置き場所だけ作る
RUN if id ubuntu > /dev/null 2>&1; then userdel --remove ubuntu 2> /dev/null; fi \
    && groupadd "${GNAME}" --gid "${GID}" \
    && useradd "${UNAME}" --uid "${UID}" --gid "${GID}" \
    && mkdir -p /etc/sudoers.d \
    && echo "${UNAME} ALL=NOPASSWD: ALL" > /etc/sudoers.d/sudoers


# ------------------------------------------------------------------------------------------------------------------------
FROM base AS builder
ARG UNAME
# ツールはビルド済みの配布物を入れるため、コンパイラーはnvimのtree-sitterパーサーを作るCだけでよい
# hadolint ignore=DL3008
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        gcc \
        git \
        libc6-dev
USER ${UNAME}
ENV HOME=/home/${UNAME}
WORKDIR ${HOME}


# ------------------------------------------------------------------------------------------------------------------------
FROM builder AS mise
# builderのSHELL（pipefail付き）を引き継ぐが、hadolintはステージをまたいで追えないため明示する
SHELL ["/bin/bash", "-o", "pipefail", "-c"]
ARG GID
ARG GNAME
ARG UID
ARG UNAME
# 値を変えると、以降のRUNをキャッシュを使わずに実行し、latest指定のツールとmise本体を更新する（build-dev-envが毎回変える）
ARG MISE_REFRESH

RUN curl -fsSL https://mise.run | sh
ENV PATH="${HOME}/.local/bin:${PATH}"

COPY --chown="${UNAME}:${GNAME}" ./config/mise/ ${HOME}/.config/mise/
# ~/.cache（miseのダウンロードキャッシュやuvのキャッシュ）と ~/.npm はキャッシュマウントにし、次回のビルドで再利用する
RUN --mount=type=secret,id=GITHUB_TOKEN,mode=0444 \
    --mount=type=cache,target=/home/${UNAME}/.cache,uid=${UID},gid=${GID} \
    --mount=type=cache,target=/home/${UNAME}/.npm,uid=${UID},gid=${GID} \
    GITHUB_TOKEN="$(cat /run/secrets/GITHUB_TOKEN)" && export GITHUB_TOKEN && \
    mise install

RUN --mount=type=secret,id=GITHUB_TOKEN,mode=0444 \
    --mount=type=cache,target=/home/${UNAME}/.cache,uid=${UID},gid=${GID} \
    --mount=type=cache,target=/home/${UNAME}/.npm,uid=${UID},gid=${GID} \
    GITHUB_TOKEN="$(cat /run/secrets/GITHUB_TOKEN)" && export GITHUB_TOKEN && \
    eval "$(mise activate bash)" && \
    mise run install-bins

COPY --chown="${UNAME}:${GNAME}" ./config/nvim ${HOME}/.config/nvim
RUN --mount=type=cache,target=/home/${UNAME}/.cache,uid=${UID},gid=${GID} \
    eval "$(mise activate bash)" \
    && mise run setup-nvim

RUN mise run slim

# 大きいツールは out/<名前> に分け、最終ステージで別々のレイヤーにする。変わっていないツールのレイヤーは、再ビルドしても使い回される
# ツールを外しても最終ステージのCOPYが失敗しないよう、なければ空のディレクトリにする
RUN split() { \
        mkdir -p "out/$1${HOME}"; \
        if [ -e "$2" ]; then \
            mkdir -p "out/$1${HOME}/$(dirname "$2")" \
            && mv "$2" "out/$1${HOME}/$2"; \
        fi; \
    } \
    && split java .local/share/mise/installs/java \
    && split ffmpeg .local/share/mise/installs/ffmpeg \
    && split aws-cli .local/share/mise/installs/aqua-aws-aws-cli \
    && split sam-cli .local/share/mise/installs/pipx-aws-sam-cli \
    && split mise .local/bin/mise \
    && split claude .local/share/claude \
    && split rest .local \
    && split rest .config


# ------------------------------------------------------------------------------------------------------------------------
FROM base
LABEL maintainer="miya10kei <miya10kei@gmail.com>"

ARG DKID
ARG GID
ARG GNAME
ARG UID
ARG UNAME

ENV DEBIAN_FRONTEND=noninteractive
ENV LANG=en_US.UTF-8
ENV LANGUAGE=$LANG
ENV LC_ALL=$LANG
ENV TZ=Asia/Tokyo

# /usr/share/i18nはlocale-genの元データで、ロケールを作った後は使わない
# hadolint ignore=DL3008
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    apt-get update \
    && apt-get install -y --no-install-recommends \
        bsdmainutils \
        ca-certificates \
        curl \
        dnsutils \
        git \
        less \
        locales \
        lsof \
        make \
        openssh-client \
        pass \
        postgresql-client \
        pulseaudio-utils \
        redis-tools \
        sudo \
        tzdata \
        unzip \
        wget \
        zip \
        zsh \
    && locale-gen --purge $LANG \
    && rm -rf /usr/share/i18n

RUN groupadd docker --gid "${DKID}" \
    && usermod -aG docker "${UNAME}"

USER ${UNAME}
ENV  HOME="/home/${UNAME}"

# --linkを付けると、前のレイヤーが変わっても、中身が同じ後のレイヤーを使い回せる。/etc/passwdを読めず名前を解決できないため、数値で指定する
COPY --link --from=mise --chown="${UID}:${GID}" "${HOME}/out/java/" /
COPY --link --from=mise --chown="${UID}:${GID}" "${HOME}/out/ffmpeg/" /
COPY --link --from=mise --chown="${UID}:${GID}" "${HOME}/out/aws-cli/" /
COPY --link --from=mise --chown="${UID}:${GID}" "${HOME}/out/sam-cli/" /
COPY --link --from=mise --chown="${UID}:${GID}" "${HOME}/out/mise/" /
COPY --link --from=mise --chown="${UID}:${GID}" "${HOME}/out/claude/" /
COPY --link --from=mise --chown="${UID}:${GID}" "${HOME}/out/rest/" /

ENV PATH="${HOME}/.local/bin:${PATH}"
ENV MISE_DATA_DIR="${HOME}/.local/share/mise"

# Playwrightのブラウザは開発コンテナではなく、公式イメージのコンテナ（mise -C ~/.dotfiles run playwright-browser start）で動かす
# CDPのポートは PLAYWRIGHT_CDP_PORT で決め、接続先とmiseのタスクはこの値を使う（変えるときは config/playwright/cli.config.json も直す）
# 名前にMCPと付くが、playwright-cliが読む環境変数なので消さない。ブラウザが動いていないときは、手元で起動せず接続エラーになる
ENV PLAYWRIGHT_CDP_PORT="9222"
ENV PLAYWRIGHT_MCP_CDP_ENDPOINT="http://localhost:${PLAYWRIGHT_CDP_PORT}"
ENV PLAYWRIGHT_MCP_ISOLATED="true"
# playwright-cli install などがブラウザを手元に取ってこないようにする。npm install時のダウンロードにも効くため、開発コンテナ内のPlaywrightのテストを手元のブラウザで動かすときは、実行時に PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD= で外す
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD="1"

# 単一ファイルのbind mountはgit pull等でinodeが置き換わると追従しないため、マウントされる~/.dotfiles配下へのsymlinkにする
RUN ln -fns "${HOME}/.dotfiles/.zshrc" "${HOME}/.zshrc"

WORKDIR $HOME

CMD ["zsh"]
