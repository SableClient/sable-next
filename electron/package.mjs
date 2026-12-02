import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { create } from 'tar';

const here = dirname(fileURLToPath(import.meta.url));
const version =
  process.env.VERSION || JSON.parse(readFileSync(join(here, '../package.json'), 'utf8')).version;
const builder = createRequire(import.meta.url).resolve('electron-builder/cli.js');

const args = process.argv.slice(2);
const sandboxed = args.includes('--sandboxed');
const payload = args.includes('--payload');
if (sandboxed && process.platform !== 'darwin') {
  throw new Error('The sandboxed build requires macOS.');
}
const stable = process.env.SABLE_BUILD_FLAVOR === 'stable';
let config = stable ? 'electron-builder.stable.yml' : 'electron-builder.nightly.yml';
let identifier = stable ? 'moe.sable.client' : 'moe.sable.next.nightly';
if (sandboxed) {
  config = 'electron-builder.sandboxed.yml';
  identifier = 'moe.sable.client.sandboxed';
}
const env = { ...process.env, VITE_APP_VERSION: version, SABLE_IDENTIFIER: identifier };

execFileSync(process.execPath, [join(here, 'build.mjs'), '--release'], { stdio: 'inherit', env });
execFileSync(
  process.execPath,
  [join(here, '../scripts/ci/upload-sentry-sourcemaps.mjs'), join(here, 'dist')],
  { stdio: 'inherit', env }
);
execFileSync(
  process.execPath,
  [
    builder,
    '--publish',
    'never',
    `-c.extraMetadata.version=${version}`,
    '--config',
    config,
    ...args.filter((arg) => arg !== '--sandboxed' && arg !== '--payload'),
  ],
  { cwd: here, stdio: 'inherit' }
);

function findUnpacked(directory, depth) {
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const path = join(directory, entry.name);
    if (entry.name === 'app.asar.unpacked') found.push(path);
    else if (depth > 0) found.push(...findUnpacked(path, depth - 1));
  }
  return found;
}

if (payload) {
  const release = join(here, 'release');
  const unpacked = findUnpacked(release, 4);
  if (unpacked.length !== 1) throw new Error(`Expected one packaged app, found ${unpacked.length}`);
  const staging = join(release, 'payload');
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(join(staging, 'app'), { recursive: true });
  const built = join(here, 'dist');
  for (const name of readdirSync(built)) {
    if (name.endsWith('.cjs') && name !== 'bootstrap.cjs') {
      cpSync(join(built, name), join(staging, 'app', name));
    }
  }
  // Signed by electron-builder, unlike the copies in dist.
  const addons = join(unpacked[0], 'dist');
  for (const name of readdirSync(addons)) {
    if (name.endsWith('.node')) cpSync(join(addons, name), join(staging, 'app', name));
  }
  cpSync(join(here, '../dist'), join(staging, 'dist'), {
    recursive: true,
    filter: (path) => !path.endsWith('.map') && !/^sable_wasm_bg-.*\.wasm$/.test(basename(path)),
  });
  await create(
    {
      gzip: true,
      portable: true,
      cwd: staging,
      file: join(release, `sable-${version}-payload-${process.platform}-${process.arch}.tar.gz`),
    },
    ['app', 'dist']
  );
  rmSync(staging, { recursive: true, force: true });
}
