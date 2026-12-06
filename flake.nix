# Development shell: Node and pnpm to build tools/ and run the tests.
#
#   nix develop                       # or `direnv allow` with .envrc
#   pnpm install --frozen-lockfile
#   pnpm test && pnpm build           # unit tests, then rebuild tools/defexplorer
#   pnpm test:e2e                     # Playwright, against the Chromium from this shell
#
# The gem itself is built by COSMOS, not by this shell, so it is packaged with the
# Ruby and RubyGems of the COSMOS version you run (see README "Build the gem yourself"):
#
#   /path/to/cosmos/openc3.sh cli rake stamp               # after `pnpm build`
#   /path/to/cosmos/openc3.sh cli rake build VERSION=X.Y.Z
#
# Node 24 and pnpm 10 match the Docker build in the README.
{
  description = "Definition Explorer COSMOS tool plugin: development shell";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.11";

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forAll = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      devShells = forAll (pkgs: {
        default = pkgs.mkShell {
          packages = [
            pkgs.nodejs_24
            pkgs.pnpm_10
          ]
          ++ pkgs.lib.optional pkgs.stdenv.hostPlatform.isLinux pkgs.chromium;

          # Playwright's own browser downloads don't run on NixOS; use this Chromium instead
          env = pkgs.lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux {
            CHROME_PATH = "${pkgs.chromium}/bin/chromium";
            PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = "1";
          };

          shellHook = ''
            echo "defexplorer: node $(node --version), pnpm $(pnpm --version)"
          '';
        };
      });

      formatter = forAll (pkgs: pkgs.nixfmt);
    };
}
