{
  lib,
  stdenv,
  importPnpmLock,
  iplConfigHook,
  sable-wasm-raw,
  sable-wasm-bindgen-cli,
  binaryen,
  nodejs_26,
  pnpm_12,
}:
stdenv.mkDerivation (finalAttrs: {
  pname = "sable-wasm";
  version = "0";

  src = lib.fileset.toSource {
    root = ../../.;
    fileset = lib.fileset.unions [
      ../../.cargo/config.toml
      ../../Cargo.lock
      ../../electron/package.json
      ../../package.json
      ../../patches
      ../../pnpm-lock.yaml
      ../../pnpm-workspace.yaml
      ../../scripts/build/build-wasm.mjs
      ../../scripts/lib/cargo.mjs
      ../../scripts/lib/download.mjs
      ../../src/worker/wasm-debug.ts
    ];
  };

  __structuredAttrs = true;
  __darwinAllowLocalNetworking = true;
  strictDeps = true;

  mitmCache = importPnpmLock {
    inherit (finalAttrs) pname version;
    lockFile = ../../pnpm-lock.yaml;
  };

  nativeBuildInputs = [
    pnpm_12
    iplConfigHook
    nodejs_26
    sable-wasm-bindgen-cli
    binaryen
  ];

  env = {
    SABLE_WASM_PREBUILT = "${sable-wasm-raw}/lib";
  };

  # On macOS, pnpm 12 only trusts the proxy certificate through the cafile in .npmrc.
  prePnpmInstall = lib.optionalString stdenv.hostPlatform.isDarwin ''echo "cafile=$SSL_CERT_FILE" >> "$HOME/.npmrc"'';

  buildPhase = ''
    runHook preBuild
    # The script waits forever on its lock if this folder is missing.
    mkdir -p src/generated
    pnpm wasm:build
    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall
    cp -r src/generated/wasm $out
    runHook postInstall
  '';
})
