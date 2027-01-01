{
  lib,
  stdenv,
  craneLib,
  rustPlatform,
  llvmPackages,
  aws-lc,
  libayatana-appindicator,
  libpulseaudio,
  librsvg,
  openssl,
  perl,
  pipewire,
  pkg-config,
  sqlcipher,
  webkitgtk_4_1,
  xdotool,
}: let
  unfilteredRoot = ../../.;

  src = lib.fileset.toSource {
    root = unfilteredRoot;
    fileset = lib.fileset.unions [
      (craneLib.fileset.commonCargoSources ../../crates)
      (craneLib.fileset.commonCargoSources ../../plugins)
      (craneLib.fileset.commonCargoSources ../../src-tauri)
      ../../.cargo
      ../../.clippy.toml
      ../../Cargo.lock
      ../../Cargo.toml
      ../../crates/matrix-markup/fixtures
      ../../crates/sable-core/src/search/tests/golden_documents.json
      ../../crates/sable-model/tests/fixtures
      ../../package.json
      ../../src-tauri/tauri.conf.json
      ../../vendor
    ];
  };

  commonArgs = {
    pname = "sable-workspace";
    version = "0";
    inherit src;

    strictDeps = true;

    buildInputs =
      [
        aws-lc
        sqlcipher
      ]
      ++ lib.optionals stdenv.hostPlatform.isLinux [
        libayatana-appindicator
        librsvg
        webkitgtk_4_1
        xdotool
        openssl
        pipewire
        libpulseaudio
        stdenv.cc.cc.lib
      ];

    nativeBuildInputs = [
      pkg-config
      rustPlatform.bindgenHook
      perl
    ];

    cargoExtraArgs = "--locked --workspace --exclude app --all-features";

    CARGO_PROFILE = "dev";
    LIBSQLITE3_SYS_USE_PKG_CONFIG = "1";
    NIX_OUTPATH_USED_AS_RANDOM_SEED = "uwusabluwu";
    OPENSSL_NO_VENDOR = "1";
  };

  cargoArtifacts = craneLib.buildDepsOnly commonArgs;

  wasmArgs = {
    pname = "sable-wasm-raw";
    version = "0";
    inherit src;

    doCheck = false;
    strictDeps = true;

    cargoExtraArgs = "--locked -p sable-wasm -p sable-model-wasm";

    CARGO_BUILD_TARGET = "wasm32-unknown-unknown";
    CARGO_PROFILE = "wasm-release";

    AR_wasm32_unknown_unknown = lib.getExe' llvmPackages.bintools-unwrapped "llvm-ar";
    CC_wasm32_unknown_unknown = lib.getExe llvmPackages.clang-unwrapped;
  };

  wasmWorkerBuild = "cargoWithProfile build --locked -p sable-search-worker";
  wasmCargoArtifacts = craneLib.buildDepsOnly (wasmArgs
    // {
      # cargoCheckCommand = true is a no-op, clippy is not needed on the release profile.
      cargoCheckCommand = "true";
      postBuild = wasmWorkerBuild;
    });
  wasm = craneLib.buildPackage (wasmArgs
    // {
      cargoArtifacts = wasmCargoArtifacts;
      postBuild = ''${wasmWorkerBuild} --message-format json-render-diagnostics >> "$cargoBuildLog"'';
    });

  addonsArgs = {
    pname = "sable-electron-addons";
    version = "0";
    inherit src;

    doCheck = false;
    strictDeps = true;

    cargoExtraArgs = "--locked -p sable-node -p sable-audiofox";

    CARGO_PROFILE = "release";
    LIBSQLITE3_SYS_USE_PKG_CONFIG = "1";
    NIX_OUTPATH_USED_AS_RANDOM_SEED = "uwusabluwu";
    OPENSSL_NO_VENDOR = "1";

    buildInputs =
      [
        aws-lc
        sqlcipher
      ]
      ++ lib.optionals stdenv.hostPlatform.isLinux [
        openssl
        pipewire
        libpulseaudio
        stdenv.cc.cc.lib
      ];

    nativeBuildInputs = [
      pkg-config
      rustPlatform.bindgenHook
    ];
  };
  addonsCargoArtifacts = craneLib.buildDepsOnly (addonsArgs // {cargoCheckCommand = "true";});
  addons = craneLib.buildPackage (addonsArgs // {cargoArtifacts = addonsCargoArtifacts;});
in {inherit src commonArgs cargoArtifacts wasm addons;}
