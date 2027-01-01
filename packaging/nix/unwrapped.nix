{
  lib,
  stdenv,
  iplConfigHook,
  sable-wasm,
  nodejs_26,
  pnpm_12,
}: let
  fileset = lib.fileset.unions [
    ../../electron/package.json
    ../../package.json
    ../../patches
    ../../pnpm-lock.yaml
    ../../pnpm-workspace.yaml
    ../../postcss.config.js
    ../../scripts/build/csp.mjs
    ../../scripts/build/emoji-data-plugin.mjs
    ../../src
    ../../src-tauri/tauri.conf.json
    ../../static
    ../../tsconfig.json
    ../../vite.config.ts
  ];
in
  stdenv.mkDerivation (finalAttrs: {
    pname = "sable-unwrapped";
    inherit (lib.importJSON ../../package.json) version;
    inherit (sable-wasm) mitmCache prePnpmInstall;

    src = lib.fileset.toSource {
      inherit fileset;
      root = ../../.;
    };
    passthru = {inherit fileset;};

    __structuredAttrs = true;
    __darwinAllowLocalNetworking = true;
    strictDeps = true;

    nativeBuildInputs = [
      pnpm_12
      iplConfigHook
      nodejs_26
    ];

    env = {
      SABLE_FOSS = "1";
      VITE_APP_VERSION = finalAttrs.version;
    };

    buildPhase = ''
      runHook preBuild
      cp -r --no-preserve=mode ${sable-wasm} src/generated/wasm
      pnpm exec vite build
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
