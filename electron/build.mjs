import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { browserCsp } from '../scripts/build/csp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const appVersion =
  process.env.VITE_APP_VERSION ||
  JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const release = process.argv.includes('--release');
const out = join(here, 'dist');
const addons = process.platform === 'freebsd' ? ['sable_node'] : ['sable_node', 'sable_audiofox'];

execFileSync(
  'cargo',
  [
    'build',
    ...addons.flatMap((name) => ['-p', name.replace('_', '-')]),
    ...(release ? ['--release'] : []),
  ],
  {
    cwd: root,
    stdio: 'inherit',
  }
);

const target = process.env.CARGO_TARGET_DIR ?? join(root, 'target');
mkdirSync(out, { recursive: true });
for (const name of addons) {
  const library = {
    darwin: `lib${name}.dylib`,
    freebsd: `lib${name}.so`,
    linux: `lib${name}.so`,
    win32: `${name}.dll`,
  }[process.platform];
  const built = join(target, release ? 'release' : 'debug');
  copyFileSync(join(built, library), join(out, `${name}.node`));
  const pdb = join(built, `${name}.pdb`);
  if (process.platform === 'win32' && existsSync(pdb)) copyFileSync(pdb, join(out, `${name}.pdb`));
}

if (process.platform === 'linux') {
  const prebuild = join(
    here,
    'node_modules/@vencord/venmic/prebuilds',
    `venmic-addon-linux-${process.arch}`,
    'node-napi-v7.node'
  );
  if (existsSync(prebuild)) copyFileSync(prebuild, join(out, `venmic-${process.arch}.node`));
}

const { csp } = JSON.parse(readFileSync(join(root, 'src-tauri/tauri.conf.json'), 'utf8')).app
  .security;
const policy = browserCsp(csp);
const payloadKeyFile = join(here, 'payload-key.pem');
const payloadKey = existsSync(payloadKeyFile) ? readFileSync(payloadKeyFile, 'utf8') : '';

await build({
  entryPoints: {
    bootstrap: join(here, 'src/bootstrap.ts'),
    main: join(here, 'src/main.ts'),
    preload: join(here, 'src/preload.ts'),
    'core-host': join(here, 'src/core-host.ts'),
    'audiofox-host': join(here, 'src/audiofox-host.ts'),
  },
  outdir: out,
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['electron', './sable_node.node'],
  define: {
    __SABLE_CSP__: JSON.stringify(policy),
    __SABLE_IDENTIFIER__: JSON.stringify(process.env.SABLE_IDENTIFIER ?? 'moe.sable.next'),
    __SABLE_APP_VERSION__: JSON.stringify(appVersion),
    __SABLE_PAYLOAD_KEY__: JSON.stringify(payloadKey),
    __SABLE_SENTRY__: JSON.stringify({
      dsn: process.env.VITE_SENTRY_DSN,
      environment: process.env.VITE_SENTRY_ENVIRONMENT,
      release: process.env.VITE_APP_VERSION,
    }),
  },
  sourcemap: true,
});

// Downloaded payloads only run in a shell built from the same inputs.
const manifest = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));
delete manifest.devDependencies;
delete manifest.optionalDependencies;
const electronMajor = createRequire(import.meta.url)('electron/package.json').version.split('.')[0];
const shell = createHash('sha256')
  .update(`electron ${electronMajor}\n`)
  .update(JSON.stringify(manifest))
  .update(readFileSync(join(out, 'bootstrap.cjs')));
for (const name of readdirSync(here).sort()) {
  if (/^(electron-builder.*\.yml|entitlements.*\.plist|after-pack\.mjs)$/.test(name)) {
    shell.update(readFileSync(join(here, name)));
  }
}
writeFileSync(join(out, 'shell-id'), shell.digest('hex'));
