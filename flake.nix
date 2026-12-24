# SPDX-License-Identifier: AGPL-3.0-or-later
{
  inputs = {
    nixpkgs.url = "https://channels.nixos.org/nixos-unstable/nixexprs.tar.zst";
    rust-overlay = {
      url = "github:oxalica/rust-overlay";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    {
      self,
      nixpkgs,
      rust-overlay,
    }:
    let
      inherit (nixpkgs) lib;
      forAllSystems =
        f:
        lib.genAttrs [
          "x86_64-linux"
          "aarch64-linux"
          "aarch64-darwin"
        ] (system: f nixpkgs.legacyPackages.${system});
    in
    {
      packages = forAllSystems (
        pkgs:
        let
          callPackage = lib.callPackageWith (pkgs // packages // { src = self; });
          packages = {
            sable-wasm-bindgen-cli = callPackage ./packaging/nix/wasm-bindgen-cli.nix { };
            sable-unwrapped = callPackage ./packaging/nix/unwrapped.nix { };
            sable = callPackage ./packaging/nix/sable.nix { };
            sable-desktop = callPackage ./packaging/nix/desktop.nix { };
            default = packages.sable;
          };
        in
        packages
      );

      devShells = forAllSystems (pkgs: {
        default = pkgs.callPackage ./packaging/nix/shell.nix {
          inherit rust-overlay;
          inherit (self.packages.${pkgs.stdenv.hostPlatform.system}) sable-unwrapped sable-desktop;
        };
      });

      checks = forAllSystems (
        pkgs:
        let
          inherit (self.packages.${pkgs.stdenv.hostPlatform.system}) sable-unwrapped;
          pnpmCheck =
            name: script:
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
          test = "test";
          typecheck = "check";
          knip = "knip";
        }
        // {
          build = self.packages.${pkgs.stdenv.hostPlatform.system}.sable;
        }
      );
    };
}
