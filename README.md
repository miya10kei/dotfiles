# dotfiles

個人用の開発環境設定ファイル（dotfiles）を管理するリポジトリ。

## 前提条件

- Docker
- [mise](https://mise.jdx.dev/)（ホストで `mise trust ~/.dotfiles/mise.toml` を一度実行しておく）
- `GITHUB_TOKEN` 環境変数（イメージのビルド時）

## セットアップ

```bash
# Docker開発環境のビルド（GITHUB_TOKENが必要）
export GITHUB_TOKEN=<your-token>
mise -C ~/.dotfiles run build-dev-env

# dotfilesのデプロイ（Docker環境用）
# コンテナ起動時に .zshrc から自動で実行される。手で再実行するときは次のとおり
mise -C ~/.dotfiles dot apply --yes
```

開発コンテナ（dev-env）はホストで `lde`（`zshrc.d/docker.zsh` の `launch_dev_env`）を実行して起動し、`ade` で入る。ホストに `/dev/kvm` があるときは、Androidエミュレータ用に `/dev/kvm` とそのグループ（GIDは起動時に読む）もコンテナへ渡す。

配置は `mise.toml` の `[dotfiles]` と、その前後に走るフック（`[bootstrap.hooks]`）で定義している。個別に配置するときは対象を指定する。フックも毎回走るため、不要なら `--no-hooks` を付ける（例: `mise -C ~/.dotfiles --no-hooks dot apply ~/.config/nvim`）。

その他の作業は `mise.toml` の `[tasks]` に定義している。一覧は `mise -C ~/.dotfiles tasks ls` で確認できる。

## Androidエミュレータ

x86_64のLinuxで `/dev/kvm` が使えるときだけ動く（GoogleのLinux版エミュレータはx86_64のみ）。SDKは `data-volume/android-sdk` に入るため、コンテナを作り直しても残る。

```bash
# 初回だけ。SDKの利用規約（https://developer.android.com/studio/terms）に同意して入れる
ANDROID_SDK_ACCEPT_LICENSES=yes mise -C ~/.dotfiles run android-sdk-setup

# 画面なしで起動し、起動が終わるまで待つ（新しいシェルでは ANDROID_HOME と PATH が設定済み）
emulator -avd kura -no-window -no-audio -gpu swiftshader_indirect &
adb wait-for-device
until [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1 ]; do sleep 3; done
adb exec-out screencap -p > screen.png
```

エミュレータからホストの `127.0.0.1` へは `10.0.2.2` で届く（dev-envは `--net=host`）。入れるのは `platform-tools`、`emulator`、`platforms;android-37.0`、`build-tools;37.0.0`、`ndk;27.1.12297006`、`system-images;android-36;google_apis;x86_64` で、AVDは `kura`。

## macOSホストの初期設定

```bash
# Homebrewとmiseを入れてから、caskなどをタスクで入れる
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
brew install mise
mise trust ~/.dotfiles/mise.toml
mise -C ~/.dotfiles run brew-install
mise -C ~/.dotfiles run deploy-zsh
```
