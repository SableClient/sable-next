{
  lib,
  stdenv,
  src,
  importPnpmLock,
  iplConfigHook,
  sable-wasm-bindgen-cli,
  sable-wasm-raw,
  binaryen,
  nodejs_26,
  pnpm_12,
}:
stdenv.mkDerivation (finalAttrs: {
  pname = "sable-unwrapped";
  inherit (lib.importJSON ../../package.json) version;
  inherit src;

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
    SABLE_FOSS = "1";
    SABLE_WASM_PREBUILT = "${sable-wasm-raw}/lib";
    VITE_APP_VERSION = finalAttrs.version;
  };

  # On macOS, pnpm 12 only trusts the proxy certificate through the cafile in .npmrc.
  prePnpmInstall = lib.optionalString stdenv.hostPlatform.isDarwin ''echo "cafile=$SSL_CERT_FILE" >> "$HOME/.npmrc"'';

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
