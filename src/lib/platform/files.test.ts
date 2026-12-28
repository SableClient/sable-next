import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import {
  fileNameFromPath,
  filtersFor,
  mimeFromName,
  pickFiles,
  saveBytes,
  saveUrl,
  saveFile,
  saveImageToPhotos,
  saveVideoToPhotos,
  savesNatively,
  shareFile,
  shareLink,
  sharesNatively,
  withResolvedMime,
} from './files';
import type { ElectronBridge } from './electron';

const mocks = vi.hoisted(() => ({
  androidFs: {
    createNewPublicFile: vi.fn(),
    createNewPublicImageFile: vi.fn(),
    getMetadata: vi.fn(),
    PublicGeneralPurposeDir: { Download: 'Download' },
    PublicImageDir: { Pictures: 'Pictures' },
    openReadFileStream: vi.fn(),
    openWriteFileStream: vi.fn(),
    removeFile: vi.fn(),
    scanPublicFile: vi.fn(),
    setPublicFilePending: vi.fn(),
    showOpenFilePicker: vi.fn(),
  },
  dialogOpen: vi.fn(),
  dialogSave: vi.fn(),
  fsMkdir: vi.fn(),
  fsReadFile: vi.fn(),
  fsRemove: vi.fn(),
  isTauri: vi.fn(),
  invoke: vi.fn(),
  osType: vi.fn(),
  fsWriteFile: vi.fn(),
  appCacheDir: vi.fn(),
  shareNative: vi.fn(),
  shareText: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: mocks.isTauri, invoke: mocks.invoke }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: mocks.dialogOpen, save: mocks.dialogSave }));
vi.mock('@tauri-apps/plugin-fs', () => ({
  mkdir: mocks.fsMkdir,
  readFile: mocks.fsReadFile,
  remove: mocks.fsRemove,
  writeFile: mocks.fsWriteFile,
}));
vi.mock('@tauri-apps/api/path', () => ({
  appCacheDir: mocks.appCacheDir,
  downloadDir: () => Promise.resolve('/dl'),
  join: (...parts: string[]) => Promise.resolve(parts.join('/')),
}));
vi.mock('@choochmeque/tauri-plugin-sharekit-api', () => ({
  shareFile: mocks.shareNative,
  shareText: mocks.shareText,
}));
vi.mock('@tauri-apps/plugin-os', () => ({ type: mocks.osType }));
vi.mock('tauri-plugin-android-fs-api', () => mocks.androidFs);

beforeEach(() => {
  mocks.isTauri.mockReturnValue(false);
  mocks.osType.mockReturnValue('linux');
  mocks.dialogOpen.mockReset();
  mocks.dialogSave.mockReset();
  mocks.fsMkdir.mockReset();
  mocks.fsMkdir.mockResolvedValue(undefined);
  mocks.fsReadFile.mockReset();
  mocks.fsRemove.mockReset();
  mocks.fsRemove.mockResolvedValue(undefined);
  mocks.invoke.mockReset();
  mocks.androidFs.createNewPublicFile.mockReset();
  mocks.androidFs.createNewPublicImageFile.mockReset();
  mocks.androidFs.showOpenFilePicker.mockReset();
  mocks.androidFs.getMetadata.mockReset();
  mocks.androidFs.openReadFileStream.mockReset();
  mocks.androidFs.removeFile.mockReset();
  mocks.androidFs.scanPublicFile.mockReset();
  mocks.androidFs.setPublicFilePending.mockReset();
  mocks.androidFs.openWriteFileStream.mockReset();
  mocks.androidFs.createNewPublicFile.mockResolvedValue({ uri: 'content://downloads/file' });
  mocks.androidFs.createNewPublicImageFile.mockResolvedValue({ uri: 'content://pictures/file' });
  mocks.androidFs.openWriteFileStream.mockImplementation(() =>
    Promise.resolve(new WritableStream())
  );
  mocks.androidFs.setPublicFilePending.mockResolvedValue(undefined);
  mocks.androidFs.scanPublicFile.mockResolvedValue(undefined);
  mocks.fsWriteFile.mockReset();
  mocks.fsWriteFile.mockResolvedValue(undefined);
  mocks.appCacheDir.mockResolvedValue('/cache');
  mocks.shareNative.mockReset();
  mocks.shareNative.mockResolvedValue(undefined);
  mocks.shareText.mockReset();
  mocks.shareText.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubElectron(bridge: Partial<ElectronBridge>): void {
  vi.stubGlobal('sableElectron', bridge satisfies Partial<ElectronBridge>);
}

test.each([
  ['darwin', true],
  ['win32', false],
  ['linux', false],
] as const)('Electron native sharing on %s is %s', (platform, supported) => {
  stubElectron({ platform });
  expect(sharesNatively()).toBe(supported);
});

test('Electron passes file bytes to its native share bridge', async () => {
  const share = vi.fn().mockResolvedValue(undefined);
  stubElectron({ platform: 'darwin', shareFile: share });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]))));

  await expect(shareFile('blob:wave', 'wave.png')).resolves.toBe('saved');
  expect(share).toHaveBeenCalledWith({ name: 'wave.png', bytes: new Uint8Array([1, 2, 3]) });
  expect(mocks.shareNative).not.toHaveBeenCalled();
});

test('Electron share failures are reported as failures', async () => {
  stubElectron({ platform: 'darwin', shareFile: vi.fn().mockRejectedValue(new Error('failed')) });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1]))));
  await expect(shareFile('blob:wave', 'wave.png')).resolves.toBe('failed');
});

test('a picked path yields its basename on either separator', () => {
  expect(fileNameFromPath('/home/kris/holiday.png', 0)).toBe('holiday.png');
  expect(fileNameFromPath('C:\\Users\\kris\\holiday.png', 0)).toBe('holiday.png');
});

test('a path with no basename still names the attachment', () => {
  expect(fileNameFromPath('/', 2)).toBe('attachment-3');
});

test('the media type comes from the extension, which the path does not carry', () => {
  expect(mimeFromName('holiday.PNG')).toBe('image/png');
  expect(mimeFromName('clip.mov')).toBe('video/quicktime');
});

test('an archive and an animated png carry the type their handler needs', () => {
  expect(mimeFromName('sable-emotes-1.zip')).toBe('application/zip');
  expect(mimeFromName('wave.apng')).toBe('image/apng');
});

test('native files use maintained MIME mappings beyond the media formats', () => {
  expect(mimeFromName('notes.md')).toBe('text/markdown');
  expect(mimeFromName('app.webmanifest')).toBe('application/manifest+json');
  expect(mimeFromName('voice.opus')).toBe('audio/opus');
});

test('an unknown or absent extension falls back to a generic type', () => {
  expect(mimeFromName('archive.zzz')).toBe('application/octet-stream');
  expect(mimeFromName('README')).toBe('application/octet-stream');
  expect(mimeFromName('png')).toBe('application/octet-stream');
});

test.each(['', 'application/octet-stream', 'application/ogg'])(
  'an ogg file reported as %j resolves to audio/ogg',
  (type) => {
    const file = new File([new Uint8Array(1)], 'memo.ogg', { type });
    expect(withResolvedMime(file).type).toBe('audio/ogg');
  }
);

test.each([
  ['main.ts', 'video/mp2t'],
  ['main.ts', 'video/vnd.dlna.mpeg-tts'],
  ['module.mts', 'video/mp2t'],
])('a TypeScript file named %s reported as %j is sent as source', (name, type) => {
  const file = new File([new Uint8Array(1)], name, { type });
  expect(withResolvedMime(file).type).toBe('application/typescript');
});

test('a file with a trustworthy type is left untouched', () => {
  const file = new File([new Uint8Array(1)], 'memo.ogg', { type: 'video/ogg' });
  expect(withResolvedMime(file)).toBe(file);
  const unknown = new File([new Uint8Array(1)], 'blob.zzz', { type: '' });
  expect(withResolvedMime(unknown)).toBe(unknown);
});

test('a wildcard accept expands to every extension of that type', () => {
  const filters = filtersFor('image/*');
  expect(filters).toHaveLength(1);
  expect(filters?.[0].extensions).toContain('png');
  expect(filters?.[0].extensions).toContain('webp');
  expect(filters?.[0].extensions).not.toContain('mp4');
});

test('an exact accept matches only that type', () => {
  expect(filtersFor('application/pdf')?.[0].extensions).toEqual(['pdf']);
});

test('native filters include MIME aliases and deduplicate explicit extensions', () => {
  const extensions = filtersFor('image/jpeg,.JPG,.camera')?.[0].extensions;
  expect(extensions).toEqual(['jpg', 'jpeg', 'jpe', 'camera']);
  expect(filtersFor('.pdf')?.[0].extensions).toEqual(['pdf']);
});

test('accepting anything leaves the dialog unfiltered', () => {
  expect(filtersFor('*/*')).toBeUndefined();
  expect(filtersFor('*')).toBeUndefined();
  expect(filtersFor('')).toBeUndefined();
});

test('an accept naming nothing known leaves the dialog unfiltered', () => {
  expect(filtersFor('application/x-nonesuch')).toBeUndefined();
});

test('Android opens the platform picker and preserves the provider metadata', async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('android');
  const uri = { uri: 'content://media/1', documentTopTreeUri: null };
  mocks.androidFs.showOpenFilePicker.mockResolvedValue([uri]);
  mocks.androidFs.getMetadata.mockResolvedValue({
    type: 'File',
    name: 'photo.jpg',
    mimeType: 'image/jpeg',
    lastModified: new Date(1_700_000_000_000),
  });
  mocks.androidFs.openReadFileStream.mockResolvedValue(
    new Blob([new Uint8Array([1, 2, 3])]).stream()
  );

  const files = await pickFiles('image/*,video/*');

  expect(mocks.androidFs.showOpenFilePicker).toHaveBeenCalledWith({
    pickerType: 'Gallery',
    mimeTypes: ['image/*', 'video/*'],
    multiple: true,
  });
  expect(files?.map(({ name, type, lastModified }) => ({ name, type, lastModified }))).toEqual([
    { name: 'photo.jpg', type: 'image/jpeg', lastModified: 1_700_000_000_000 },
  ]);
  expect(await files?.[0]?.bytes()).toEqual(new Uint8Array([1, 2, 3]));
});

test('Android uses the document picker for arbitrary attachments', async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('android');
  mocks.androidFs.showOpenFilePicker.mockResolvedValue([]);

  await pickFiles('*');

  expect(mocks.androidFs.showOpenFilePicker).toHaveBeenCalledWith({
    pickerType: 'FilePicker',
    mimeTypes: [],
    multiple: true,
  });
});

test('iOS reads and removes the picker copy', async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('ios');
  mocks.dialogOpen.mockResolvedValue('/tmp/photo.jpg');
  mocks.fsReadFile.mockResolvedValue(new Uint8Array([1, 2, 3]));
  mocks.fsRemove.mockResolvedValue(undefined);

  const files = await pickFiles('image/*,video/*');

  expect(mocks.dialogOpen).toHaveBeenCalledWith(
    expect.objectContaining({ multiple: true, pickerMode: 'media' })
  );
  expect(files?.map(({ name, type }) => ({ name, type }))).toEqual([
    { name: 'photo.jpg', type: 'image/jpeg' },
  ]);
  expect(mocks.fsRemove).toHaveBeenCalledWith('/tmp/photo.jpg');
});

test('iOS keeps a readable attachment when picker cleanup fails', async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('ios');
  mocks.dialogOpen.mockResolvedValue('/tmp/photo.jpg');
  mocks.fsReadFile.mockResolvedValue(new Uint8Array([1, 2, 3]));
  mocks.fsRemove.mockRejectedValue(new Error('cleanup failed'));

  const files = await pickFiles('image/*');

  expect(files).toHaveLength(1);
  expect(files?.[0]?.name).toBe('photo.jpg');
});

test('Android saves downloads to the public Downloads collection', async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('android');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]))));

  await expect(saveFile('https://example.org/report.pdf', 'report.pdf')).resolves.toBe('saved');

  expect(mocks.androidFs.createNewPublicFile).toHaveBeenCalledWith(
    'Download',
    'report.pdf',
    'application/pdf',
    { isPending: true, requestPermission: true }
  );
  expect(mocks.androidFs.setPublicFilePending).toHaveBeenCalledWith(
    { uri: 'content://downloads/file' },
    false
  );
  expect(mocks.androidFs.scanPublicFile).toHaveBeenCalledWith({ uri: 'content://downloads/file' });
});

test('Android names a download with no extension after its bytes and drops path characters (#1139)', async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('android');
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(png)));

  await expect(saveFile('blob:avatar', 'she/her')).resolves.toBe('saved');

  expect(mocks.androidFs.createNewPublicFile).toHaveBeenCalledWith(
    'Download',
    'she_her.png',
    'image/png',
    { isPending: true, requestPermission: true }
  );
});

test('Android saves images to the public Pictures collection', async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('android');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]))));

  await expect(saveImageToPhotos('https://example.org/photo.jpg', 'photo.jpg')).resolves.toBe(
    'saved'
  );

  expect(mocks.androidFs.createNewPublicImageFile).toHaveBeenCalledWith(
    'Pictures',
    'photo.jpg',
    'image/jpeg',
    { isPending: true, requestPermission: true }
  );
});

test('Android retries a public image under a new name when MediaStore refuses the first (#1165)', async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('android');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]))));
  vi.spyOn(Date, 'now').mockReturnValue(1000);
  mocks.androidFs.createNewPublicImageFile
    .mockRejectedValueOnce(new Error('Failed to build unique file'))
    .mockResolvedValueOnce({ uri: 'content://pictures/second' });
  const written: Uint8Array[] = [];
  mocks.androidFs.openWriteFileStream.mockResolvedValue(
    new WritableStream<Uint8Array>({ write: (chunk) => void written.push(chunk) })
  );

  await expect(saveImageToPhotos('https://example.org/image.png', 'image.png')).resolves.toBe(
    'saved'
  );

  expect(mocks.androidFs.createNewPublicImageFile).toHaveBeenLastCalledWith(
    'Pictures',
    'image-1000.png',
    'image/png',
    { isPending: true, requestPermission: true }
  );
  expect(mocks.androidFs.openWriteFileStream).toHaveBeenCalledWith({
    uri: 'content://pictures/second',
  });
  expect(written).toEqual([new Uint8Array([1, 2, 3])]);
});

test('Android retries the whole save when MediaStore runs out of names on publishing (#1441)', async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('android');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]))));
  vi.spyOn(Date, 'now').mockReturnValue(1000);
  mocks.androidFs.createNewPublicImageFile
    .mockResolvedValueOnce({ uri: 'content://pictures/first' })
    .mockResolvedValueOnce({ uri: 'content://pictures/second' });
  mocks.androidFs.setPublicFilePending.mockRejectedValueOnce(
    new Error('Failed to build unique file')
  );

  await expect(saveImageToPhotos('https://example.org/image.png', 'image.png')).resolves.toBe(
    'saved'
  );

  expect(mocks.androidFs.removeFile).toHaveBeenCalledWith({ uri: 'content://pictures/first' });
  expect(mocks.androidFs.createNewPublicImageFile).toHaveBeenLastCalledWith(
    'Pictures',
    'image-1000.png',
    'image/png',
    { isPending: true, requestPermission: true }
  );
  expect(mocks.androidFs.setPublicFilePending).toHaveBeenLastCalledWith(
    { uri: 'content://pictures/second' },
    false
  );
});

test('an image with no type or extension is saved by its bytes, as a profile picture is (#510)', async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('android');
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(png)));

  await expect(saveImageToPhotos('blob:avatar', 'Sumo')).resolves.toBe('saved');

  expect(mocks.androidFs.createNewPublicImageFile).toHaveBeenCalledWith(
    'Pictures',
    'Sumo.png',
    'image/png',
    { isPending: true, requestPermission: true }
  );
});

test('iOS sends image bytes to the native Photos command', async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('ios');
  mocks.invoke.mockResolvedValue(undefined);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]))));

  await expect(saveImageToPhotos('https://example.org/photo.png', 'photo.png')).resolves.toBe(
    'saved'
  );

  expect(mocks.invoke).toHaveBeenCalledWith('save_media_to_photos', new Uint8Array([1, 2, 3]), {
    headers: { filename: 'photo.png', 'mime-type': 'image%2Fpng' },
  });
});

test('iOS sends video bytes and their media type to Photos', async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('ios');
  mocks.invoke.mockResolvedValue(undefined);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]))));
  await expect(saveVideoToPhotos('blob:video', 'clip.mov', 'video/quicktime')).resolves.toBe(
    'saved'
  );
  expect(mocks.invoke).toHaveBeenCalledWith('save_media_to_photos', new Uint8Array([1, 2, 3]), {
    headers: { filename: 'clip.mov', 'mime-type': 'video%2Fquicktime' },
  });
});

test('iOS carries a non-ASCII filename a header value cannot hold', async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('ios');
  mocks.invoke.mockResolvedValue(undefined);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1]))));

  await expect(saveImageToPhotos('https://example.org/p.png', 'été 😂.png')).resolves.toBe('saved');

  const options = (mocks.invoke.mock.calls.at(-1) ?? [])[2] as {
    headers: Record<string, string>;
  };
  const { headers } = options;
  expect(headers.filename).toBe(encodeURIComponent('été 😂.png'));
  for (const value of Object.values(headers)) expect(value).toMatch(/^[ -~]*$/);
});

test('the share sheet is native everywhere it exists, and nowhere on the web', () => {
  mocks.isTauri.mockReturnValue(false);
  expect(sharesNatively()).toBe(false);

  mocks.isTauri.mockReturnValue(true);
  for (const os of ['android', 'ios']) {
    mocks.osType.mockReturnValue(os);
    expect(sharesNatively()).toBe(true);
  }
});

test('sharing writes the media to the cache and hands over a file URL', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]))));

  expect(await shareFile('blob:media', 'holiday.png')).toBe('saved');
  expect(mocks.fsWriteFile).toHaveBeenCalledWith(
    '/cache/outgoing-share/holiday.png',
    new Uint8Array([1, 2, 3])
  );
  expect(mocks.shareNative).toHaveBeenCalledWith('/cache/outgoing-share/holiday.png', {
    mimeType: 'image/png',
    title: 'holiday.png',
    position: undefined,
  });
});

test('a name iOS could not parse as a URL is reduced to one that it can', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1]))));

  await shareFile('blob:media', 'Screenshot 2026 09 06 at 14.32.png');
  expect(mocks.fsWriteFile).toHaveBeenCalledWith(
    '/cache/outgoing-share/Screenshot-2026-09-06-at-14.32.png',
    expect.anything()
  );
  expect(mocks.shareNative).toHaveBeenCalledWith(
    '/cache/outgoing-share/Screenshot-2026-09-06-at-14.32.png',
    expect.objectContaining({ title: 'Screenshot 2026 09 06 at 14.32.png' })
  );
});

test('the sheet anchors from the top of the shared item', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(new Uint8Array([1]))))
  );
  const anchor: DOMRect = {
    x: 20,
    y: 60,
    left: 20,
    top: 60,
    right: 60,
    bottom: 100,
    width: 40,
    height: 40,
    toJSON: () => ({}),
  };

  mocks.osType.mockReturnValue('ios');
  await shareFile('blob:media', 'holiday.png', 'image/png', anchor);
  expect(mocks.shareNative).toHaveBeenLastCalledWith(
    '/cache/outgoing-share/holiday.png',
    expect.objectContaining({ position: { x: 20, y: 60 } })
  );
});

test('a body carrying a path cannot write outside the cache directory', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1]))));

  await shareFile('blob:media', '../../etc/passwd', 'image/png');
  expect(mocks.fsWriteFile).toHaveBeenCalledWith('/cache/outgoing-share/passwd', expect.anything());
});

test('the staged file never sits where the Android plugin copies it, which would truncate it', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]))));
  mocks.osType.mockReturnValue('android');

  await shareFile('blob:media', 'holiday.png');
  expect(mocks.fsMkdir).toHaveBeenCalledWith('/cache/outgoing-share', { recursive: true });
  expect(mocks.shareNative).not.toHaveBeenCalledWith('/cache/holiday.png', expect.anything());
});

test('the staged copy is removed once Android or iOS has taken its own', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(new Uint8Array([1]))))
  );

  for (const os of ['android', 'ios']) {
    mocks.osType.mockReturnValue(os);
    mocks.fsRemove.mockClear();
    await shareFile('blob:media', 'holiday.png');
    expect(mocks.fsRemove).toHaveBeenCalledWith('/cache/outgoing-share/holiday.png');
  }

  mocks.shareNative.mockRejectedValueOnce(new Error('Share cancelled'));
  mocks.fsRemove.mockClear();
  expect(await shareFile('blob:media', 'holiday.png')).toBe('failed');
  expect(mocks.fsRemove).toHaveBeenCalledWith('/cache/outgoing-share/holiday.png');
});

test('a failed cleanup does not turn a share into a failure', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1]))));
  mocks.osType.mockReturnValue('android');
  mocks.fsRemove.mockRejectedValue(new Error('not found'));

  expect(await shareFile('blob:media', 'holiday.png')).toBe('saved');
});

test('a refused share reports the failure rather than throwing', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1]))));
  mocks.shareNative.mockRejectedValue(new Error('cancelled'));

  expect(await shareFile('blob:media', 'holiday.png')).toBe('failed');
});

test('saved bytes reach Android Downloads with the type their name declares', async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('android');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]))));
  vi.stubGlobal('URL', { ...URL, createObjectURL: () => 'blob:bytes', revokeObjectURL: () => {} });

  await expect(saveBytes(new Uint8Array([1, 2, 3]), 'wave.png', 'image/png')).resolves.toBe(
    'saved'
  );

  expect(mocks.androidFs.createNewPublicFile).toHaveBeenCalledWith(
    'Download',
    'wave.png',
    'image/png',
    {
      isPending: true,
      requestPermission: true,
    }
  );
});

test('saved bytes go through the iOS save dialog rather than an anchor', async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('ios');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]))));
  vi.stubGlobal('URL', { ...URL, createObjectURL: () => 'blob:bytes', revokeObjectURL: () => {} });
  mocks.dialogSave.mockResolvedValue('/Documents/wave.png');

  await expect(saveBytes(new Uint8Array([1, 2, 3]), 'wave.png', 'image/png')).resolves.toBe(
    'saved'
  );

  expect(mocks.dialogSave).toHaveBeenCalledWith({ defaultPath: 'wave.png' });
  expect(mocks.fsWriteFile).toHaveBeenCalled();
});

test('a cancelled save dialog is not reported as a failure', async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('ios');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]))));
  vi.stubGlobal('URL', { ...URL, createObjectURL: () => 'blob:bytes', revokeObjectURL: () => {} });
  mocks.dialogSave.mockResolvedValue(null);

  await expect(saveBytes(new Uint8Array([1, 2, 3]), 'wave.png', 'image/png')).resolves.toBe(
    'cancelled'
  );
});

test('a browser saves a url through a download link', async () => {
  const link = { click: vi.fn(), href: '', download: '' };
  vi.stubGlobal('document', { createElement: () => link });

  await expect(saveUrl('blob:clip', 'clip.mp4')).resolves.toBe('saved');

  expect(link).toMatchObject({ href: 'blob:clip', download: 'clip.mp4' });
  expect(link.click).toHaveBeenCalledOnce();
});

test('Electron saves natively, having a dialog of its own', () => {
  expect(savesNatively()).toBe(false);

  stubElectron({});

  expect(savesNatively()).toBe(true);
});

test('Electron opens the native dialog and hands back the files', async () => {
  const pick = vi
    .fn<ElectronBridge['pickFiles']>()
    .mockResolvedValue([{ name: 'photo.jpg', bytes: new Uint8Array([1, 2, 3]) }]);
  stubElectron({ pickFiles: pick });

  const files = await pickFiles('image/*');

  expect(pick).toHaveBeenCalledOnce();
  const request = pick.mock.calls[0][0];
  expect(request.multiple).toBe(true);
  expect(request.filters.flatMap((filter) => filter.extensions)).toContain('jpg');
  expect(files?.map(({ name, type }) => ({ name, type }))).toEqual([
    { name: 'photo.jpg', type: 'image/jpeg' },
  ]);
});

test('a cancelled Electron dialog leaves the caller without files', async () => {
  stubElectron({ pickFiles: vi.fn().mockResolvedValue([]) });

  expect(await pickFiles('image/*')).toEqual([]);
});

test('a refused Electron pick reports the failure rather than throwing', async () => {
  stubElectron({ pickFiles: vi.fn().mockRejectedValue(new Error('no dialog')) });
  const onFailure = vi.fn();

  await expect(pickFiles('image/*', onFailure)).resolves.toEqual([]);
  expect(onFailure).toHaveBeenCalled();
});

test.each([
  ['wave.png', 'image/png', filtersFor('image/png')],
  ['modpack.mrpack', 'application/octet-stream', []],
  ['modpack.mrpack', 'application/zip', []],
] as const)('Electron saves %s (%s) through the native dialog', async (name, type, filters) => {
  const save = vi.fn().mockResolvedValue({ path: '/tmp/download' });
  stubElectron({ saveFile: save });
  const response = new Response('attachment', { headers: { 'Content-Type': type } });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));

  await expect(saveFile('blob:attachment', name)).resolves.toBe('saved');
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ name, filters, askLocation: true }));
});

test('a cancelled Electron save is not reported as a failure', async () => {
  stubElectron({ saveFile: vi.fn().mockResolvedValue(null) });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1]))));

  await expect(saveFile('blob:wave', 'wave.png')).resolves.toBe('cancelled');
});

test('an Electron download skips the dialog when it is not asked about', async () => {
  const save = vi.fn().mockResolvedValue({ path: '/dl/wave.png' });
  stubElectron({ saveFile: save });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]))));

  await expect(saveFile('blob:wave', 'wave.png', false)).resolves.toBe('saved');

  expect(save).toHaveBeenCalledWith(expect.objectContaining({ askLocation: false }));
});

test('iOS shares a link as a URL so the link share sheet opens', async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('ios');
  mocks.invoke.mockResolvedValue(undefined);

  await shareLink('https://example.org/post');

  expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('share_url', {
    url: 'https://example.org/post',
  });
  expect(mocks.shareText).not.toHaveBeenCalled();
});

test('Android shares a link through the share sheet as text', async () => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('android');

  await shareLink('https://example.org/post');

  expect(mocks.shareText).toHaveBeenCalledExactlyOnceWith('https://example.org/post');
  expect(mocks.invoke).not.toHaveBeenCalled();
});
