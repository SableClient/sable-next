{
  lib,
  stdenv,
  craneLib,
  rustPlatform,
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
      ../../crates/sable-core/src/search/tests/golden_documents.json
      ../../crates/sable-model/fixtures
      ../../crates/sable-model/tests/fixtures
      ../../crates/sable-search/tests/fixtures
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
    NIX_OUTPATH_USED_AS_RANDOM_SEED = "uwusabluwu";
  };

  cargoArtifacts = craneLib.buildDepsOnly commonArgs;
in {inherit src commonArgs cargoArtifacts;}
