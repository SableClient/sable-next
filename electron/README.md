# Electron packaging and update metadata

Build the web assets with `pnpm build`, then run
`pnpm --dir electron package --linux`, `--mac` or `--win`. On FreeBSD, `--linux dir -c.electronDist=/usr/local/share/electron45` packages
against the system Electron.
Set `VERSION` to override the root package version. macOS builds include a DMG and an update ZIP.
For a stable package, build the web assets and package with `SABLE_BUILD_FLAVOR=stable`.

To build `Sable Sandboxed`, run `SABLE_BUILD_FLAVOR=stable pnpm build`, then
`pnpm --dir electron package --sandboxed --mac`. It uses the MAS runtime with App Sandbox
and Hardened Runtime. Signing requires the team's Developer ID Application certificate;
pass `-c.mac.identity=YOUR_TEAM_ID` to use another team.

Packages are written to `electron/release/sandboxed`. The app stores data in its own
`moe.sable.client.sandboxed` container and requires a fresh login. Update by installing
a new DMG. It shares stable's link schemes; macOS must route links to the app you are
using.

`package.mjs` picks `electron-builder.stable.yml` or `electron-builder.nightly.yml`, both
extending `electron-builder.yml`, from `SABLE_BUILD_FLAVOR`: only `stable` builds the stable
package. Stable builds keep the Tauri identity (`moe.sable.client`) and its data directory;
nightlies keep the Tauri nightly identity (`moe.sable.next.nightly`) and install alongside
stable as `Sable Nightly`.
On first launch the app copies the Tauri app's permission grants, telemetry consent and
smooth-scrolling choice (`src/tauri-import.ts`).

Sign-in opens the system browser and returns to a one-shot listener on `127.0.0.1`
(RFC 8252 loopback redirect).

Link schemes are unchanged by app renames: stable uses `moe.sable.app` and `sable`;
nightly uses `moe.sable.next`, not `moe.sable.next.nightly`.
Flatpak, deb and rpm declare them in their desktop entry. Only AppImage, tarball and
development runs register a handler in `~/.local/share/applications` at startup.

Update feeds:

- Stable: `https://git.sable.moe/SableClient/sable-next/releases/download/latest/`
- Nightly: `https://git.sable.moe/SableClient/sable-next/releases/download/nightly/`

Packaging generates `latest-mac.yml`, `latest-linux.yml`, `latest-linux-arm64.yml` and `latest.yml` (Windows); versions containing
`-nightly.` use `nightly` instead of `latest`. The Intel macOS build, made on GitHub for stable releases only, uploads its manifest as
`latest-mac-x64.yml`, and `electron/merge-mac-manifests.mjs` folds it into the arm64 `latest-mac.yml`. `--publish never` disables
electron-builder uploads but still generates these manifests.

CI runs `node electron/publish-updates.mjs` with `TAG`, `VERSION`, `SHA` and
`FORGEJO_TOKEN`. The tagged release must exist. `FORGEJO_URL` and
`FORGEJO_REPOSITORY` default to this repository.

The script uploads installers and blockmaps to the tagged release, then publishes
channel manifests with versioned download URLs. Failed uploads leave the channel
manifest unchanged. Nightly pruning preserves releases referenced by those manifests.

The main process uses `electron-updater` with the feed for the channel chosen in
Settings → About. Stable macOS releases are signed and notarized, so they can install updates. Nightlies built without the signing secrets are unsigned and cannot.
Pass `-c.extraMetadata.autoUpdate=false` to disable it.

## Payload updates

`package.json` starts `dist/bootstrap.cjs`, the shell. It runs the app code (`main.cjs`, `preload.cjs`,
`core-host.cjs`, `audiofox-host.cjs` and the native addons) and web assets from
`<appData>/<identifier>.electron/payloads/<version>/` when a staged payload is newer than the package and
was built for the same shell, and the packaged copies otherwise. `build.mjs` writes the shell id to
`dist/shell-id`, hashed from the bootstrap bundle, the Electron major version, `package.json` without its
dependencies, the electron-builder configs, the entitlements and `after-pack.mjs`. A change to any of them
needs a full install.

`package.mjs --payload` writes `sable-<version>-payload-<platform>-<arch>.tar.gz`, with the addons that
electron-builder signed. `publish-updates.mjs` signs a `<channel>-payload-<platform>-<arch>.json` feed entry
with the Ed25519 key in `ELECTRON_PAYLOAD_SIGNING_KEY` and skips it when the secret is unset. The app checks
entries against `payload-key.pem`, and builds without that file never download payloads. To set up the key:

```sh
node -e "
const { writeFileSync } = require('node:fs');
const { privateKey, publicKey } = require('node:crypto').generateKeyPairSync('ed25519');
writeFileSync('payload-signing.pem', privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
writeFileSync('electron/payload-key.pem', publicKey.export({ type: 'spki', format: 'pem' }));
"
```

Store `payload-signing.pem` as the `ELECTRON_PAYLOAD_SIGNING_KEY` secret on Forgejo and GitHub, commit
`electron/payload-key.pem`, then delete the private key file.

A payload that does not show its window and start its core within two launches is rolled back and not
offered again. macOS,
Windows and Linux installs other than Flatpak and distribution packages take payload updates. When the
latest payload needs a newer shell, AppImage, macOS and Windows fall back to `electron-updater`, and deb,
rpm and tarball installs show the package update notice.

## Proxy

Pass Chromium's `--proxy-server` switch:

```sh
# Linux
sable --proxy-server=socks5://127.0.0.1:9050
# macOS
open -a Sable --args --proxy-server=socks5://127.0.0.1:9050
# Windows
Sable.exe --proxy-server=socks5://127.0.0.1:9050
```

It applies to the window and the Sable core. `socks5://` resolves host names on the proxy,
`socks://` is SOCKS4 and `host:port` is an HTTP proxy. Credentials and per-scheme rules
(`http=a:1;https=b:2`) are not supported, and the core refuses to start with the latter.

Calls use WebRTC over UDP, which SOCKS does not carry. Set Settings → Calls → Network interfaces
for calls to "Only through a proxy" to keep them off the direct route.

## HEVC video on Linux

Chromium has no software HEVC decoder, so HEVC videos only play when the GPU decodes them through
VA-API, otherwise the timeline offers a download. Check that the driver decodes HEVC:

```sh
vainfo 2>/dev/null | grep HEVC | grep VAEntrypointVLD
```

NVIDIA needs [nvidia-vaapi-driver](https://github.com/elFarto/nvidia-vaapi-driver). If `vainfo`
lists HEVC but videos still don't play, launch with `--enable-features=VaapiIgnoreDriverChecks`.
