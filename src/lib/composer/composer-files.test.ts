// @vitest-environment happy-dom

import { expect, test } from 'vitest';

import {
  filesFrom,
  previewKind,
  replaceFile,
  restoreFile,
  stageFiles,
  toggleSpoiler,
  unstageFile,
} from './composer-files';

function file(name: string): File {
  return new File(['x'], name, { type: 'image/png' });
}

test('an item list stands in for an empty file list', () => {
  const pasted = file('pasted.png');
  const transfer = {
    files: [],
    getData: () => '',
    items: [
      { kind: 'string', getAsFile: () => null },
      { kind: 'file', getAsFile: () => pasted },
    ],
  } as unknown as DataTransfer;

  expect(filesFrom(transfer)).toEqual([pasted]);
});

test('staging appends and keeps every entry addressable', () => {
  let id = 0;
  const nextId = (): number => id++;

  const one = stageFiles([], [file('one.png')], nextId);
  const both = stageFiles(one, [file('two.png')], nextId);

  expect(both.map((item) => item.file.name)).toEqual(['one.png', 'two.png']);
  expect(both.map((item) => item.id)).toEqual([0, 1]);
});

test('unstaging removes only the addressed entry', () => {
  let id = 0;
  const staged = stageFiles([], [file('one.png'), file('two.png')], () => id++);

  expect(unstageFile(staged, 0).map((item) => item.file.name)).toEqual(['two.png']);
  expect(unstageFile(staged, 9)).toHaveLength(2);
});

test('only images and videos get a preview and a spoiler', () => {
  expect(previewKind(file('one.png'))).toBe('image');
  expect(previewKind(new File(['x'], 'clip.webm', { type: 'video/webm' }))).toBe('video');
  expect(previewKind(new File(['x'], 'report.pdf', { type: 'application/pdf' }))).toBeNull();
});

test('an undone removal puts the file back where it was, once', () => {
  let id = 0;
  const staged = stageFiles([], [file('a.png'), file('b.png'), file('c.png')], () => id++);
  const removed = staged[1];
  const without = unstageFile(staged, removed.id);

  const restored = restoreFile(without, removed, 1);
  expect(restored.map((item) => item.file.name)).toEqual(['a.png', 'b.png', 'c.png']);
  expect(restoreFile(restored, removed, 1)).toEqual(restored);
});

test('a cropped file replaces the staged one and keeps its options', () => {
  let id = 0;
  const staged = toggleSpoiler(
    stageFiles([], [file('a.png'), file('b.png')], () => id++),
    0
  );
  const cropped = file('a-cropped.png');

  const replaced = replaceFile(staged, 0, cropped);
  expect(replaced[0]).toEqual({ ...staged[0], file: cropped });
  expect(replaced[1]).toBe(staged[1]);
  expect(replaceFile(staged, 99, cropped)).toEqual(staged);
});
