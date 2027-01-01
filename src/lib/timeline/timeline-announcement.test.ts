import { expect, test } from 'vitest';

import { previewMessage } from '#lib/features/room/timeline/preview-message.js';

import { arrivalAnnouncement } from './timeline-announcement.js';

const t = (key: string, options?: Record<string, unknown>) =>
  `${key}:${Object.values(options ?? {}).join('|')}`;
const from = (body: string, name: string | null = 'Alice') =>
  previewMessage('a', body, { sender: '@a:x', sender_name: name });

test('a single arrival at the live edge reads sender and text', () => {
  expect(arrivalAnnouncement([from('hello\n  there')], true, t)).toBe(
    'timeline.newMessagePreview:Alice|hello there'
  );
});

test('bursts and off-edge arrivals fall back to the count', () => {
  expect(arrivalAnnouncement([from('a'), from('b')], true, t)).toBe('timeline.newMessages:2');
  expect(arrivalAnnouncement([from('a')], false, t)).toBe('timeline.newMessages:1');
});
