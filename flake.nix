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
      url = "github:oxalica/rust-overlay";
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
          ];
        };

        toolchain = pkgs.rust-bin.fromRustupToolchainFile ./rust-toolchain.toml;
        craneLib = (crane.mkLib pkgs).overrideToolchain toolchain;
        rust = pkgs.callPackage ./packaging/nix/rust.nix {inherit craneLib;};
      in
        f {inherit pkgs toolchain craneLib rust;});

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
        rust,
        ...
      }: let
        callPackage = lib.callPackageWith (pkgs
          // packages
          // {
            src = self;
            inherit craneLib;
          });

        packages = {
          sable-wasm-bindgen-cli = pkgs.${wasmBindgenCliAttr};
          sable-unwrapped = callPackage ./packaging/nix/unwrapped.nix {};
          sable = callPackage ./packaging/nix/sable.nix {};
          sable-desktop = callPackage ./packaging/nix/desktop.nix {};
          sable-wasm-raw = rust.wasm;
          default = packages.sable;
        };
      in
        packages
    );

    devShells = forAllSystems ({
      pkgs,
      toolchain,
      ...
    }: {
      default = pkgs.callPackage ./packaging/nix/shell.nix {
        inherit toolchain;
        inherit (self.packages.${pkgs.stdenv.hostPlatform.system}) sable-unwrapped sable-desktop;
      };
    });

    checks = forAllSystems (
      {
        pkgs,
        craneLib,
        rust,
        ...
      }: let
        inherit (self.packages.${pkgs.stdenv.hostPlatform.system}) sable-unwrapped;

        sable-clippy = craneLib.cargoClippy (
          rust.commonArgs
          // {
            inherit (rust) cargoArtifacts;
            cargoClippyExtraArgs = "--all-targets -- -D warnings";
          }
        );

        sable-nextest = craneLib.cargoNextest (
          rust.commonArgs
          // {
            inherit (rust) cargoArtifacts;
          }
        );

        pnpmCheck = name: script:
          sable-unwrapped.overrideAttrs {
            pname = "sable-${name}";
            postPatch = "";
            buildPhase = ''
              pnpm wasm:dev
              pnpm exec svelte-kit sync
              pnpm run ${script}
            '';
            installPhase = "touch $out";
          };
      in
        lib.mapAttrs pnpmCheck {
          lint = "lint";
          fmt = "fmt:check";
          test = "test --project node --project happy-dom";
          typecheck = "check";
          knip = "knip";
        }
        // {
          inherit sable-clippy sable-nextest;
          build = self.packages.${pkgs.stdenv.hostPlatform.system}.sable;
        }
    );
  };
}
