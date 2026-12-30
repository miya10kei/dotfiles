# dotfiles

個人用の開発環境設定ファイル（dotfiles）を管理するリポジトリ。

## 前提条件

- Docker
- [mise](https://mise.jdx.dev/)（ホストで `mise trust ~/.dotfiles/mise.toml` を一度実行しておく）

## セットアップ

```bash
# Docker開発環境のビルド
# GitHubの回数制限（403 や rate limit のエラー）で失敗するときだけ、先に export GITHUB_TOKEN=<your-token> を実行する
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

ブラウザは開発コンテナに入れず、Playwright公式イメージから作るコンテナ `playwright` を1つだけ起動する。中でChromium（playwright-cliがCDPで接続する）と `playwright run-server`（Playwrightのテストが接続する）の両方が動き、どちらかが終了するとコンテナごと止まる。止まったコンテナは残るので、`docker logs playwright` で原因を確かめる（`status` は止まっていることを示して終了コード 1 になる）。次の `start` はコンテナを作り直し、ログも消える。次のタスクは開発コンテナの中で実行する（排他に `flock` を使う）。

```bash
mise -C ~/.dotfiles run playwright-browser start   # 動いていれば何もしない
mise -C ~/.dotfiles run playwright-browser status
mise -C ~/.dotfiles run playwright-browser stop    # コンテナごと消える
```

- コンテナは `--network container:dev-env` で開発コンテナのネットワークに入る。dev-envは `--net=host` のため、実質ホストのネットワークを共有する。認証のないCDPが `127.0.0.1:9222`、run-serverが `127.0.0.1:9223` で待ち受ける。同じホストの他のプロセスは、どちらにも接続してブラウザを操作できる（run-serverは `--unsafe` を付けないため、接続側はブラウザの起動引数や実行ファイルを指定できない）。`--no-sandbox` のChromiumからは、ホストの loopback のサービスにも届く
- イメージの版は `PLAYWRIGHT_IMAGE`、開発コンテナの名前（既定は `dev-env`）は `PLAYWRIGHT_DEV_CONTAINER`、CDPのポート（既定は `9222`）は `PLAYWRIGHT_CDP_PORT`、run-serverのポート（既定は `9223`）は `PLAYWRIGHT_SERVER_PORT` で変える。`PLAYWRIGHT_IMAGE` は、タグが `vX.Y.Z` で始まるイメージを指定する（digest指定は使えない）
- CDPのポートを変えるときは、リポジトリ直下の `Dockerfile` の `PLAYWRIGHT_CDP_PORT` を書き換える（`PLAYWRIGHT_MCP_CDP_ENDPOINT` と、タスクが使うポートはこの値から決まる）。あわせて `config/playwright/cli.config.json` の `cdpEndpoint`（JSONのため値を直書きしている）も直す。環境変数がないときにタスクが使う既定値は `mise.toml` の `port=` にある。環境変数が設定されていればそちらが優先され、このファイルは環境変数がないときだけ使われる
- 初回の `start` は、公式イメージに同じ版の `playwright-core` を足したイメージ（`config/playwright/Dockerfile`）をビルドする。版と `config/playwright/Dockerfile` が同じなら、2回目以降はビルドもダウンロードもしない
- イメージの版を上げるときは、`mise.toml` の `playwright-browser` の `base_image` の既定値を書き換え、`stop` してから `start` する（run-serverの版はタグから決まる）。このREADMEに直接書いている版（`1.65`）も直し、接続するリポジトリのPlaywrightのマイナー版をそろえる。動いているコンテナは版が変わっても作り直されない（版が違うと警告が出る）。公開から7日未満の版はビルドが失敗する。使わなくなった `dotfiles-playwright:*` のイメージは `docker image rm` で消す
- 接続先は、playwright-cliが読む環境変数（リポジトリ直下の `Dockerfile` の `PLAYWRIGHT_MCP_CDP_ENDPOINT`・`PLAYWRIGHT_MCP_ISOLATED`）と、`~/.playwright/cli.config.json`（`config/playwright/` から配置）で決める。`isolated` により、セッションごとにタブとCookieが分かれる
- コンテナが動いていないときは、手元でブラウザを起動せず `ECONNREFUSED` で失敗する
- リポジトリ直下の `Dockerfile` の `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1` は開発コンテナ全体に効く。他のプロジェクトでPlaywrightのテストを手元のブラウザで走らせると、ブラウザがなく失敗する。その場合は、実行時に `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD= npx playwright install chromium` でブラウザを入れる
- skillは `playwright-cli install --skills` の出力（`config/claude/skills/playwright-cli/`）に、この環境の前提を足したもの。playwright-cliの版を上げたら、同じコマンドで出し直して差分を取り込む

### Playwrightのテストをコンテナのブラウザで動かす

環境変数 `PW_TEST_CONNECT_WS_ENDPOINT=ws://127.0.0.1:9223/` を付けると、テストランナーはコンテナのブラウザを使う。テストが起動するサーバーには `localhost` のまま届く。`chromium.launch()` を直接呼ぶコードは、この環境変数を使わず手元でブラウザを起動する。

- テスト側のPlaywrightは、コンテナと同じ 1.65 系でなければならない。メジャーかマイナーが違うと `428 Precondition Required`（`Playwright version mismatch`）で接続に失敗する。このため開発コンテナ全体には設定せず、版が合うリポジトリにだけ設定する
- 設定するリポジトリには、追跡しない `mise.local.toml` をルートに置き、コミットに混ざらないように `.git/info/exclude` にファイル名を足す。run-serverのポートを変えたときは、このファイルの値も直す。miseは親ディレクトリの設定も読むため、`.claude/worktrees/` の下のworktreeにも効く。`mise run` と、miseを有効にしたシェルに反映される

    ```toml
    [env]
    PW_TEST_CONNECT_WS_ENDPOINT = "ws://127.0.0.1:9223/"
    ```

## 音声の再生

開発コンテナの `paplay` で、手元のPC（MacかWindows）から音を鳴らす。wav・flac・oggなどを再生できる。

```bash
paplay sound.wav
```

接続先は `.zshrc` の `PULSE_SERVER` に並べてあり、SSH元、WindowsのWSLg、Macのホストの順に試して、最初に繋がったPCで鳴る。設定を反映するには、`lde` でコンテナを作り直す。

### 手元のPCの準備

- Mac: `brew install pulseaudio` で入れ、新しいシェルを開く（`.zshrc` がサーバーを起動する）。以前の設定で起動したサーバーが残っているときは、先に `pulseaudio --kill` を実行する
- Windows: WSL2に内蔵のWSLgが音を鳴らすため、追加のインストールは要らない。`lde` も次のSSH接続も、PowerShellではなくWSLの中で実行する

### SSH先のコンテナの音を鳴らす

SSH元（MacかWSL）の `~/.ssh/config` に、SSH先の14713番を手元のサーバーへ転送する設定を足す。`<host>` はSSH先の名前に置き換える。

```text
# Macの場合
Host <host>
    RemoteForward 127.0.0.1:14713 127.0.0.1:4713

# WSLの場合
Host <host>
    RemoteForward 127.0.0.1:14713 /mnt/wslg/PulseServer
```

Macのサーバーはcookieで認証するため、SSH先にも同じcookieを一度だけコピーする。WSLgは認証なしなので要らない。

```bash
ssh <host> 'mkdir -p -m 700 ~/.config/pulse'
scp -p ~/.config/pulse/cookie <host>:.config/pulse/cookie
```

- 接続中は、cookieを読めるSSH先のプロセス（WSLgの場合はSSH先のすべてのユーザー）が、手元のPCで音を鳴らせるほか、マイクの音も録れる。信頼できるホストにだけ設定する
- `Connection refused` は、どこにも繋がらないことを示す（転送が効いていないか、手元のサーバーが動いていない）。`Connection terminated` は、転送は効いているが、SSH元のサーバーが動いていない。`Access denied` は、cookieが一致していない

## macOSホストの初期設定

```bash
# Homebrewとmiseを入れてから、caskなどをタスクで入れる
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
brew install mise
mise trust ~/.dotfiles/mise.toml
mise -C ~/.dotfiles run brew-install
mise -C ~/.dotfiles run deploy-zsh
```
