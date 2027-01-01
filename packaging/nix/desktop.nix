{
  lib,
  stdenv,
  iplConfigHook,
  sable-electron-addons,
  sable-unwrapped,
  actool,
  autoPatchelfHook,
  aws-lc,
  darwin,
  electron_45,
  libpulseaudio,
  makeWrapper,
  nodejs_26,
  openssl,
  pipewire,
  pnpm_12,
  sqlcipher,
}: let
  electron = electron_45;

  web = sable-unwrapped.overrideAttrs (old: {
    env =
      old.env
      // {
        SABLE_BUILD_FLAVOR = "stable";
      };
  });
in
  stdenv.mkDerivation (finalAttrs: {
    pname = "sable-desktop";
    inherit (sable-unwrapped) version mitmCache prePnpmInstall;

    src = lib.fileset.toSource {
      root = ../../.;
      fileset = lib.fileset.unions [
        ../../electron
        ../../package.json
        ../../packaging/flatpak
        ../../patches
        ../../pnpm-lock.yaml
        ../../pnpm-workspace.yaml
        ../../scripts/build/csp.mjs
        ../../scripts/ci/sentry-cli.mjs
        ../../scripts/ci/upload-sentry-sourcemaps.mjs
        ../../src
        ../../src-tauri/icons/AppIcon.icon
        ../../src-tauri/icons/icon.ico
        ../../src-tauri/icons/icon.png
        ../../src-tauri/tauri.conf.json
      ];
    };

    __structuredAttrs = true;
    __darwinAllowLocalNetworking = true;
    strictDeps = true;

    postPatch = lib.optionalString stdenv.hostPlatform.isDarwin ''
      # --deep does not exist in nixpkgs' codesign
      substituteInPlace electron/after-pack.mjs --replace-fail "'--deep', " ""
    '';

    nativeBuildInputs =
      [
        pnpm_12
        iplConfigHook
        nodejs_26
        makeWrapper
      ]
      ++ lib.optionals stdenv.hostPlatform.isDarwin [actool darwin.sigtool]
      ++ lib.optionals stdenv.hostPlatform.isLinux [autoPatchelfHook];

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

    env = {
      ELECTRON_SKIP_BINARY_DOWNLOAD = "1";
      SABLE_BUILD_FLAVOR = "stable";
      SABLE_ADDONS_PREBUILT = "${sable-electron-addons}/lib";
      VERSION = finalAttrs.version;
    };

    buildPhase = ''
      runHook preBuild

      cp -r --no-preserve=mode ${web} dist
      cp -r ${electron.dist} electron-dist
      chmod -R u+w electron-dist
      pnpm --dir electron package ${
        if stdenv.hostPlatform.isDarwin
        then "--mac"
        else "--linux"
      } --dir \
        -c.electronDist=$PWD/electron-dist \
        -c.electronVersion=${electron.version} \
        -c.extraMetadata.autoUpdate=false

      runHook postBuild
    '';

    installPhase =
      ''
        runHook preInstall
      ''
      + lib.optionalString stdenv.hostPlatform.isDarwin ''
        mkdir -p $out/Applications
        mv electron/release/mac*/Sable.app $out/Applications

        codesign --force --sign - $out/Applications/Sable.app

        makeWrapper $out/Applications/Sable.app/Contents/MacOS/Sable $out/bin/sable
      ''
      + lib.optionalString stdenv.hostPlatform.isLinux ''
        mkdir -p $out/share/sable
        cp -r electron/release/linux*-unpacked/resources/. $out/share/sable
        echo nix > $out/share/sable/package-type

        makeWrapper ${lib.getExe electron} $out/bin/sable \
          --add-flags $out/share/sable/app.asar \
          --set-default ELECTRON_FORCE_IS_PACKAGED 1

        install -Dm644 packaging/flatpak/moe.sable.client.desktop -t $out/share/applications
        for size in 32 64 128 256; do
          install -Dm644 packaging/flatpak/icons/''${size}x''${size}.png \
            $out/share/icons/hicolor/''${size}x''${size}/apps/moe.sable.client.png
        done
      ''
      + ''
        runHook postInstall
      '';

    dontStrip = stdenv.hostPlatform.isDarwin;

    meta =
      sable-unwrapped.meta
      // {
        description = "Sable desktop app, a Matrix client";
        platforms = [
          "x86_64-linux"
          "aarch64-linux"
          "aarch64-darwin"
        ];
        mainProgram = "sable";
      };
  })
