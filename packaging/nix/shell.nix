{
  lib,
  stdenv,
  mkShell,
  toolchain,
  sableCrates,
  sable-electron-addons,
  sable-wasm,
  sable-unwrapped,
  sable-desktop,
  cargo-deny,
  cargo-machete,
  cargo-nextest,
  deadnix,
  lefthook,
  mise,
  perl,
  statix,
  typos,
  watchexec,
  electron_45,
  libayatana-appindicator,
  librsvg,
  webkitgtk_4_1,
  xdotool,
}:
mkShell {
  inputsFrom = [
    sable-unwrapped
    sable-desktop
    sable-wasm
    sable-electron-addons
  ];

  packages = [
    toolchain
    cargo-deny
    cargo-machete
    cargo-nextest
    deadnix
    lefthook
    mise
    perl
    statix
    typos
    watchexec
  ];

  buildInputs = lib.optionals stdenv.hostPlatform.isLinux [
    libayatana-appindicator
    librsvg
    webkitgtk_4_1
    xdotool
  ];

  env =
    {
      inherit (sableCrates.wasm) CC_wasm32_unknown_unknown AR_wasm32_unknown_unknown;
      # mise only runs the tasks, every tool comes from this shell.
      MISE_ENABLE_TOOLS = "";
    }
    // lib.optionalAttrs stdenv.hostPlatform.isLinux {
      # pnpm downloads the packageManager version, a binary NixOS cannot run.
      pnpm_config_pm_on_fail = "ignore";
      ELECTRON_SKIP_BINARY_DOWNLOAD = "1";
      ELECTRON_OVERRIDE_DIST_PATH = electron_45.dist;
    };

  # Tauri's Swift code builds with Xcode, which rejects the Nix SDK.
  shellHook = lib.optionalString stdenv.hostPlatform.isDarwin "unset SDKROOT DEVELOPER_DIR";
}
