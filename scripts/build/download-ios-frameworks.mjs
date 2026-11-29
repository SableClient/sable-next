import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { downloadVerified } from '../lib/download.mjs';

const frameworksDir = join(import.meta.dirname, '../../src-tauri/Frameworks');
const manifestPath = join(frameworksDir, '.manifest.json');

const frameworks = [
  {
    name: 'LiveKitWebRTC',
    url: 'https://github.com/livekit/webrtc-xcframework/releases/download/150.7871.08/LiveKitWebRTC.xcframework.zip',
    sha256: '008dbf8187843ab708afa44b65b8041d8ce8da99e530608cd85aa6ea3551529a',
  },
  {
    name: 'RustLiveKitFFI',
    url: 'https://github.com/livekit/livekit-ffi-xcframework/releases/download/0.13.4/RustLiveKitFFI.xcframework.zip',
    sha256: '8ce8b56643a331f102ec7dc9430c88e98b02dae05ab31eb6e0e01242632ddb3b',
  },
];

async function readManifest() {
  try {
    return JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch {
    return {};
  }
}

function extract(zipPath, destination) {
  const tool = spawnSync('ditto', ['--help'], { stdio: 'ignore' }).error ? 'unzip' : 'ditto';
  const args =
    tool === 'ditto' ? ['-x', '-k', zipPath, destination] : ['-q', zipPath, '-d', destination];
  const result = spawnSync(tool, args, { stdio: 'inherit' });

  if (result.status !== 0) throw new Error(`${tool} failed to extract ${zipPath}`);
}

async function provision({ name, url, sha256 }, manifest) {
  const target = join(frameworksDir, `${name}.xcframework`);

  if (manifest[name] === sha256 && existsSync(join(target, 'Info.plist'))) {
    console.log(`${name}.xcframework is already installed and verified`);
    return;
  }

  const archive = await downloadVerified(url, sha256);

  const tempDir = await mkdtemp(join(frameworksDir, '.tmp-'));

  try {
    const zipPath = join(tempDir, `${name}.zip`);
    await writeFile(zipPath, archive);
    extract(zipPath, tempDir);

    const extracted = join(tempDir, `${name}.xcframework`);

    if (!existsSync(join(extracted, 'Info.plist'))) {
      throw new Error(`${name}'s archive holds no ${name}.xcframework`);
    }

    await rm(target, { recursive: true, force: true });
    await rename(extracted, target);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }

  manifest[name] = sha256;
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Installed ${name}.xcframework`);
}

await mkdir(frameworksDir, { recursive: true });
const manifest = await readManifest();

for (const framework of frameworks) {
  await provision(framework, manifest);
}
