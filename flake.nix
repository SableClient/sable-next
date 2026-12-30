# SPDX-License-Identifier: AGPL-3.0-or-later
{
  inputs = {
    nixpkgs.url = "https://channels.nixos.org/nixos-unstable/nixexprs.tar.zst";

    crane.url = "github:ipetkov/crane";

    importPnpmLock = {
      url = "git+https://tangled.org/scrumplex.net/importPnpmLock.nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    rust-overlay = {
      # Pinned so Renovate can update it together with rust-toolchain.toml.
      url = "github:oxalica/rust-overlay/1d4d0e1bdcafcbabe88c47b106d403765008b47e";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs = {
    self,
    nixpkgs,
    crane,
    importPnpmLock,
    rust-overlay,
  }: let
    inherit (nixpkgs) lib;

    forAllSystems = f:
      lib.genAttrs [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ] (system: let
        pkgs = import nixpkgs {
          inherit system;
          overlays = [
            rust-overlay.overlays.default
            importPnpmLock.overlays.default
            (_: prev: {
              iplConfigHook = prev.iplConfigHook.overrideAttrs (old: {
                buildCommand =
                  old.buildCommand
                  + ''
                    substituteInPlace $out/nix-support/setup-hook \
                      --replace-fail 'patchShebangs node_modules/{*,.*}' \
                      'patchShebangs node_modules/{*,.*} > /dev/null' \
                      --replace-fail '--ignore-scripts' '--ignore-scripts --loglevel=warn' \
                      --replace-fail 'pnpm config list' ':'
                  '';
              });
            })
          ];
        };

        toolchain = pkgs.rust-bin.fromRustupToolchainFile ./rust-toolchain.toml;
        craneLib = (crane.mkLib pkgs).overrideToolchain toolchain;
        sableCrates = pkgs.callPackage ./packaging/nix/rust.nix {inherit craneLib;};
      in
        f {inherit pkgs toolchain craneLib sableCrates;});

    cargoLock = lib.importTOML ./Cargo.lock;

    wasmBindgen =
      lib.findFirst
      (p: p.name == "wasm-bindgen")
      (throw "wasm-bindgen not found in Cargo.lock")
      cargoLock.package;

    wasmBindgenCliAttr = "wasm-bindgen-cli_" + lib.replaceStrings ["."] ["_"] wasmBindgen.version;
  in {
    packages = forAllSystems (
      {
        pkgs,
        craneLib,
        sableCrates,
        ...
      }: let
        callPackage = lib.callPackageWith (pkgs
          // packages
          // {
            inherit craneLib;
          });

        packages = {
          default = packages.sable;

          sable-electron-addons = sableCrates.addons;
          sable-wasm-raw = sableCrates.wasm;

          sable-wasm-bindgen-cli = pkgs.${wasmBindgenCliAttr};
          sable-wasm = callPackage ./packaging/nix/wasm.nix {};
          sable-unwrapped = callPackage ./packaging/nix/unwrapped.nix {};

          sable = callPackage ./packaging/nix/sable.nix {};
          sable-desktop = callPackage ./packaging/nix/desktop.nix {};
        };
      in
        packages
    );

    devShells = forAllSystems ({
      pkgs,
      toolchain,
      sableCrates,
      ...
    }: {
      default = pkgs.callPackage ./packaging/nix/shell.nix {
        inherit toolchain sableCrates;
        inherit (self.packages.${pkgs.stdenv.hostPlatform.system}) sable-wasm sable-electron-addons sable-unwrapped sable-desktop;
      };
    });

    checks = forAllSystems (
      {
        pkgs,
        craneLib,
        sableCrates,
        ...
      }: let
        inherit (self.packages.${pkgs.stdenv.hostPlatform.system}) sable-unwrapped;

        sable-clippy = craneLib.cargoClippy (
          sableCrates.commonArgs
          // {
            inherit (sableCrates) cargoArtifacts;
            cargoClippyExtraArgs = "--all-targets -- -D warnings";
          }
        );

        sable-nextest = craneLib.cargoNextest (
          sableCrates.commonArgs
          // {
            inherit (sableCrates) cargoArtifacts;
            nativeBuildInputs = sableCrates.commonArgs.nativeBuildInputs ++ [pkgs.cacert];
            cargoNextestExtraArgs = "--no-fail-fast";
          }
        );

        webCheckSrc = lib.fileset.toSource {
          root = ./.;
          fileset = lib.fileset.unions [
            sable-unwrapped.fileset
            ./.storybook
            ./crates/sable-model/tests/fixtures
            ./crates/sable-search/tests/fixtures
            ./docs/settings.md
            ./docs/theming.md
            ./electron
            ./i18next.config.ts
            ./oxfmt.config.ts
            ./playwright.config.ts
            ./scripts/build/csp.d.mts
            ./tests
            ./vitest.config.ts
          ];
        };

        pnpmCheck = name: {
          script,
          src ? self,
        }:
          sable-unwrapped.overrideAttrs {
            inherit src;
            pname = "sable-${name}";
            postPatch = "";
            buildPhase = ''
              cp -r --no-preserve=mode ${self.packages.${pkgs.stdenv.hostPlatform.system}.sable-wasm} src/generated/wasm
              pnpm exec svelte-kit sync
              pnpm run ${script}
            '';
            installPhase = "touch $out";
          };
      in
        lib.mapAttrs pnpmCheck {
          lint.script = "lint";
          fmt.script = "fmt:check";
          knip.script = "knip";
          test = {
            script = "test --project node --project happy-dom";
            src = webCheckSrc;
          };
          typecheck = {
            script = "check";
            src = webCheckSrc;
          };
        }
        // {
          inherit sable-clippy sable-nextest;
          build = self.packages.${pkgs.stdenv.hostPlatform.system}.sable;
        }
    );
  };
}
