# Androidエミュレータ用のSDK。`mise -C ~/.dotfiles run android-sdk-setup` で入れたときだけ有効にする
if [[ -d $HOME/.dotfiles/data-volume/android-sdk/cmdline-tools/latest ]]; then
    export ANDROID_HOME="$HOME/.dotfiles/data-volume/android-sdk"
    export ANDROID_AVD_HOME="$ANDROID_HOME/avd"
    path=(
        "$ANDROID_HOME/cmdline-tools/latest/bin"
        "$ANDROID_HOME/emulator"
        "$ANDROID_HOME/platform-tools"
        $path
    )
fi
