{
  lib,
  stdenv,
  src,
  rustPlatform,
  fetchPnpmDeps,
  pnpm_12,
  pnpmConfigHook,
  nodejs_26,
  sable-wasm-bindgen-cli,
  binaryen,
  lld,
  llvmPackages,
}: let
  pnpm = pnpm_12;
in
  stdenv.mkDerivation (finalAttrs: {
    pname = "sable-unwrapped";
    inherit (lib.importJSON ../../package.json) version;
    inherit src;

    __structuredAttrs = true;
    strictDeps = true;

    cargoDeps = rustPlatform.fetchCargoVendor {
      inherit (finalAttrs) src;
      hash = "sha256-WCjSfskn8LP3HpZlp0SDkk57ZkSu/EPnTt6zgHHULH0=";
    };

    pnpmDeps = fetchPnpmDeps {
      inherit (finalAttrs) pname version src;
      inherit pnpm;
      fetcherVersion = 4;
      # pnpm leaves an empty links folder on Darwin only, drop with https://github.com/NixOS/nixpkgs/pull/575633
      preFixup = "rm -rf $storePath/{v3,v10,v11}/links";
      hash = "sha256-dLJ+4yEkTPn09LxP3A/oV1f8ecrriq2UVSTA3G4qco4=";
    };

    nativeBuildInputs = [
      pnpm
      (pnpmConfigHook.override {inherit pnpm;})
      nodejs_26
      sable-wasm-bindgen-cli
      binaryen
      lld
      rustPlatform.rust.rustc
      rustPlatform.rust.cargo
      rustPlatform.cargoSetupHook
    ];

    env = {
      CC_wasm32_unknown_unknown = lib.getExe llvmPackages.clang-unwrapped;
      AR_wasm32_unknown_unknown = lib.getExe' llvmPackages.bintools-unwrapped "llvm-ar";
      SABLE_FOSS = "1";
      VITE_APP_VERSION = finalAttrs.version;
    };

    buildPhase = ''
      runHook preBuild
      pnpm build
      runHook postBuild
    '';

    installPhase = ''
      runHook preInstall
      cp -r dist $out
      runHook postInstall
    '';

    meta = {
      description = "Sable rewrite in Rust and Svelte. An almost stable Matrix client";
      homepage = "https://git.sable.moe/SableClient/sable-next";
      license = lib.licenses.agpl3Plus;
      maintainers = with lib.maintainers; [quadradical];
      platforms = lib.platforms.all;
    };
  })
