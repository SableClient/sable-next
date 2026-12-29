import { describe, expect, it, vi } from 'vitest';

import { applyDiffs, commandFailed } from './index';

describe('applyDiffs', () => {
  it('applies a mixed pagination batch without changing the current timeline', () => {
    const current = ['newer-a', 'newer-b'];

    const next = applyDiffs(current, [
      { op: 'push_front', value: 'older-b' },
      { op: 'push_front', value: 'older-a' },
      { op: 'append', values: ['newer-c'] },
      { op: 'set', index: 3, value: 'newer-c-updated' },
    ]);

    expect(next).toEqual(['older-a', 'older-b', 'newer-a', 'newer-c-updated', 'newer-c']);
    expect(current).toEqual(['newer-a', 'newer-b']);
  });

  it.each([
    ['append', ['a', 'b'], [{ op: 'append', values: ['c', 'd'] }], ['a', 'b', 'c', 'd']],
    ['clear', ['a', 'b'], [{ op: 'clear' }], []],
    ['push_front', ['b'], [{ op: 'push_front', value: 'a' }], ['a', 'b']],
    ['push_back', ['a'], [{ op: 'push_back', value: 'b' }], ['a', 'b']],
    ['pop_front', ['a', 'b'], [{ op: 'pop_front' }], ['b']],
    ['pop_back', ['a', 'b'], [{ op: 'pop_back' }], ['a']],
    ['insert', ['a', 'c'], [{ op: 'insert', index: 1, value: 'b' }], ['a', 'b', 'c']],
    ['set', ['a', 'b'], [{ op: 'set', index: 1, value: 'c' }], ['a', 'c']],
    ['remove', ['a', 'b', 'c'], [{ op: 'remove', index: 1 }], ['a', 'c']],
    ['truncate', ['a', 'b', 'c'], [{ op: 'truncate', length: 2 }], ['a', 'b']],
    ['reset', ['a', 'b'], [{ op: 'reset', values: ['c', 'd'] }], ['c', 'd']],
  ] as const)('applies %s', (_operation, current, diffs, expected) => {
    const original = [...current];

    expect(applyDiffs(current, diffs)).toEqual(expected);
    expect(current).toEqual(original);
  });
});

describe('CoreError', () => {
  const report = {
    frames: [
      { message: 'user_profile', location: 'src/profiles.rs:40:9', debug: null },
      {
        message: 'error sending request',
        location: 'src/profiles.rs:38:14',
        debug: 'Reqwest(reqwest::Error { kind: Request })',
      },
    ],
    http: { status: 502, errcode: null, message: null, body: null, url: 'https://hs/_matrix' },
    span_trace: '0: sable_core::api::rpc\n   with method=account.user_profile',
  };

  function captureConsole() {
    const lines: unknown[][] = [];
    const spies = (['log', 'info', 'groupCollapsed', 'groupEnd'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        if (level === 'log' || level === 'info') lines.push(args);
      })
    );
    const captured = (['error', 'warn'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {})
    );
    return {
      lines,
      captured,
      restore() {
        for (const spy of [...spies, ...captured]) spy.mockRestore();
      },
    };
  }

  it.each([
    [{ code: 'failed', log_id: 'e3', report }],
    [{ code: 'denied', report }],
    [{ code: 'denied' }],
  ] as const)('keeps a failed command off the levels Sentry captures', (detail) => {
    const output = captureConsole();

    commandFailed(detail, 'members.kick');

    for (const spy of output.captured) expect(spy).not.toHaveBeenCalled();
    output.restore();
  });
});
