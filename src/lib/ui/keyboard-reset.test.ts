// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { restartFieldKeyboard } from './keyboard-reset.js';

const defaultUserAgent = navigator.userAgent;
let frames: FrameRequestCallback[] = [];

function setUserAgent(userAgent: string): void {
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: userAgent });
}

function nextFrame(): void {
  const pending = frames;
  frames = [];
  for (const callback of pending) callback(0);
}

function focusedField(): HTMLInputElement {
  const field = document.createElement('input');
  document.body.append(field);
  field.focus();
  return field;
}

beforeEach(() => {
  frames = [];
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.push(callback);
    return frames.length;
  });
  setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8)');
});

afterEach(() => {
  setUserAgent(defaultUserAgent);
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

test('moves focus away for a frame and back to the field', () => {
  const field = focusedField();

  restartFieldKeyboard(field);
  const proxy = document.activeElement;
  expect(proxy).toBeInstanceOf(HTMLTextAreaElement);

  nextFrame();
  nextFrame();

  expect(document.activeElement).toBe(field);
  expect(proxy?.isConnected).toBe(false);
});

test('keeps what was typed while focus was away', () => {
  const field = focusedField();
  const input = vi.fn();
  field.addEventListener('input', input);

  restartFieldKeyboard(field);
  (document.activeElement as HTMLTextAreaElement).value = 'h';
  nextFrame();
  nextFrame();

  expect(field.value).toBe('h');
  expect(input).toHaveBeenCalledOnce();
});

test('leaves focus alone when the user moved on', () => {
  const field = focusedField();
  const other = focusedField();
  field.focus();

  restartFieldKeyboard(field);
  other.focus();
  nextFrame();
  nextFrame();

  expect(document.activeElement).toBe(other);
  expect(document.querySelector('textarea')).toBeNull();
});

test('does nothing on desktop or for an unfocused field', () => {
  setUserAgent(defaultUserAgent);
  const field = focusedField();
  restartFieldKeyboard(field);
  expect(document.activeElement).toBe(field);

  setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8)');
  field.blur();
  restartFieldKeyboard(field);
  expect(document.querySelector('textarea')).toBeNull();
});
