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
# hadolint ignore=DL3008
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    apt-get update \
    && apt-get install -y --no-install-recommends \
        build-essential \
        ca-certificates \
        cmake \
        curl \
        gettext \
        git \
        libbz2-dev \
        libdb-dev \
        libffi-dev \
        libgdbm-dev \
        libgmp-dev \
        liblzma-dev \
        libncurses-dev \
        libreadline-dev  \
        libsqlite3-dev \
        libssl-dev \
        libtool-bin \
        ninja-build \
        pkg-config \
        python3 \
        sudo \
        unzip \
        upx \
        uuid-dev \
        xz-utils \
        zlib1g-dev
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

RUN mise run slim \
    && mkdir -p "${HOME}/out${HOME}" \
    && mv "${HOME}/.local" "${HOME}/.config" "${HOME}/out${HOME}/"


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

# aptで入るパッケージ（Chromeが依存するsystemdなど）が、GID 999のシステムグループを先に作ることがある。衝突しないよう、dockerグループをaptより前に作る
RUN groupadd docker --gid "${DKID}" \
    && usermod -aG docker "${UNAME}"

# hadolint ignore=DL3008
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    apt-get update \
    && apt-get install -y --no-install-recommends \
        bsdmainutils \
        bubblewrap \
        ca-certificates \
        curl \
        dnsutils \
        fonts-liberation \
        fonts-noto-cjk \
        fonts-noto-color-emoji \
        git \
        less \
        libasound2t64 \
        libatk-bridge2.0-0t64 \
        libatk1.0-0t64 \
        libatspi2.0-0t64 \
        libcairo2 \
        libcups2t64 \
        libdbus-1-3 \
        libdrm2 \
        libgbm1 \
        libglib2.0-0t64 \
        libgmp10 \
        libicu78 \
        libmagic1 \
        libnspr4 \
        libnss3 \
        libpango-1.0-0 \
        libpq5 \
        libx11-6 \
        libxcb1 \
        libxcomposite1 \
        libxdamage1 \
        libxext6 \
        libxfixes3 \
        libxkbcommon0 \
        libxrandr2 \
        locales \
        lsof \
        make \
        openssh-client \
        pass \
        postgresql-client \
        pulseaudio-utils \
        redis-tools \
        rlwrap \
        socat \
        sudo \
        tzdata \
        unzip \
        wget \
        zip \
        zsh \
    && locale-gen --purge $LANG

# Google ChromeはPlaywrightのchromeチャンネル（Playwright MCPの既定）が使う。aptリポジトリはamd64・arm64の両方を配布している
# インストール後は、debのpostinstが同名のgoogle-chrome.sourcesを上書きする（重複せず、apt-get updateも通る）
# hadolint ignore=DL3008
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    install -d -m 0755 /etc/apt/keyrings \
    && curl -fsSL https://dl.google.com/linux/linux_signing_key.pub -o /etc/apt/keyrings/google-chrome.asc \
    && printf 'Types: deb\nURIs: https://dl.google.com/linux/chrome/deb/\nSuites: stable\nComponents: main\nSigned-By: /etc/apt/keyrings/google-chrome.asc\n' \
        > /etc/apt/sources.list.d/google-chrome.sources \
    && apt-get update \
    && apt-get install -y --no-install-recommends google-chrome-stable

USER ${UNAME}
ENV  HOME="/home/${UNAME}"

COPY --from=mise --chown="${UNAME}:${GNAME}" "${HOME}/out/" /

ENV PATH="${HOME}/.local/bin:${PATH}"
ENV MISE_DATA_DIR="${HOME}/.local/share/mise"
# config/mise/config.tomlの[env]と同じ値。mise activateを通らないプロセス（docker exec・herdrなど）でもブラウザを見つけられるようにする
ENV PLAYWRIGHT_BROWSERS_PATH="${HOME}/.local/share/playwright"

# 単一ファイルのbind mountはgit pull等でinodeが置き換わると追従しないため、マウントされる~/.dotfiles配下へのsymlinkにする
RUN ln -fns "${HOME}/.dotfiles/.zshrc" "${HOME}/.zshrc"

WORKDIR $HOME

CMD ["zsh"]
