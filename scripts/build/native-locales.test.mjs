import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '../..');
const tauri = join(root, 'src-tauri');

const shipped = readdirSync(join(root, 'src/locales'))
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.slice(0, -'.json'.length))
  .map((code) => (code === 'pt' ? 'pt-PT' : code))
  .sort();

test('Android lists every shipped locale for the per-app language picker', () => {
  const config = readFileSync(
    join(tauri, 'gen/android/app/src/main/res/xml/locales_config.xml'),
    'utf8'
  );
  const listed = [...config.matchAll(/<locale android:name="([^"]+)"/g)].map(([, tag]) => tag);
  assert.deepEqual(listed.sort(), shipped);
});

test('iOS lists every shipped locale for the per-app language setting', () => {
  const project = readFileSync(join(tauri, 'ios-project.yml'), 'utf8');
  const [, listed] = project.match(/^\s*CFBundleLocalizations: \[(.*)\]$/m) ?? [];
  assert.ok(listed, 'CFBundleLocalizations is missing from ios-project.yml');
  assert.deepEqual(
    listed
      .split(',')
      .map((tag) => tag.trim())
      .sort(),
    shipped
  );
});
