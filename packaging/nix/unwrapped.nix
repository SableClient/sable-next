{
  lib,
  stdenv,
  src,
  iplConfigHook,
  sable-wasm,
  nodejs_26,
  pnpm_12,
}:
stdenv.mkDerivation (finalAttrs: {
  pname = "sable-unwrapped";
  inherit (lib.importJSON ../../package.json) version;
  inherit (sable-wasm) mitmCache prePnpmInstall;
  inherit src;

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
