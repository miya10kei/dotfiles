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

## Playwrightのブラウザ

ブラウザは開発コンテナに入れず、Playwright公式イメージのコンテナ `playwright` を1つだけ起動し、CDPで接続する。次のタスクは開発コンテナの中で実行する（排他に `flock` を使う）。

```bash
mise -C ~/.dotfiles run playwright-browser start   # 動いていれば何もしない
mise -C ~/.dotfiles run playwright-browser status
mise -C ~/.dotfiles run playwright-browser stop    # コンテナごと消える
```

- コンテナは `--network container:dev-env` で開発コンテナのネットワークに入る。dev-envは `--net=host` のため、実質ホストのネットワークを共有する。認証のないCDPが、ホストの `127.0.0.1:9222` で待ち受ける。同じホストの他のプロセスは、このCDPに接続してブラウザを操作できる。`--no-sandbox` のChromiumからは、ホストの loopback のサービスにも届く
- イメージの版は `PLAYWRIGHT_IMAGE`、開発コンテナの名前（既定は `dev-env`）は `PLAYWRIGHT_DEV_CONTAINER`、CDPのポート（既定は `9222`）は `PLAYWRIGHT_CDP_PORT` で変える
- ポートを変えるときは、Dockerfileの `PLAYWRIGHT_CDP_PORT` を書き換える（`PLAYWRIGHT_MCP_CDP_ENDPOINT` と、タスクが使うポートはこの値から決まる）。あわせて `config/playwright/cli.config.json` の `cdpEndpoint`（JSONのため値を直書きしている）も直す。環境変数がないときにタスクが使う既定値は `mise.toml` の `port=` にある。環境変数が設定されていればそちらが優先され、このファイルは環境変数がないときだけ使われる
- イメージの版を上げるときは、`mise.toml` の `playwright-browser` の `image` の既定値を書き換え、`stop` してから `start` する。動いているコンテナは版が変わっても作り直されない（版が違うと警告が出る）
- 接続先は、MCPとplaywright-cliの両方が読む環境変数（Dockerfileの `PLAYWRIGHT_MCP_CDP_ENDPOINT`・`PLAYWRIGHT_MCP_ISOLATED`）と、`~/.playwright/cli.config.json`（`config/playwright/` から配置）で決める。`isolated` により、セッションごとにタブとCookieが分かれる
- コンテナが動いていないときは、手元でブラウザを起動せず `ECONNREFUSED` で失敗する
- Dockerfileの `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` は開発コンテナ全体に効く。他のプロジェクトでPlaywrightのテストを手元のブラウザで走らせると、ブラウザがなく失敗する。その場合は、実行時に `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD= npx playwright install chromium` でブラウザを入れる
- skillは `playwright-cli install --skills` の出力（`config/claude/skills/playwright-cli/`）に、この環境の前提を足したもの。playwright-cliの版を上げたら、同じコマンドで出し直して差分を取り込む

## macOSホストの初期設定

```bash
# Homebrewとmiseを入れてから、caskなどをタスクで入れる
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
brew install mise
mise trust ~/.dotfiles/mise.toml
mise -C ~/.dotfiles run brew-install
mise -C ~/.dotfiles run deploy-zsh
```
