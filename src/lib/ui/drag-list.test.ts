// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest';

import {
  createDragList,
  dropInstructionAt,
  type DropInstruction,
  type DropState,
} from './drag-list.js';

type Ref = { kind: 'space'; roomId: string };

const refsEqual = (left: Ref, right: Ref): boolean => left.roomId === right.roomId;
const ref = (roomId: string): Ref => ({ kind: 'space', roomId });

describe('dropInstructionAt', () => {
  it('splits a row that can hold children into three', () => {
    expect(dropInstructionAt(2, 40, true)).toBe('above');
    expect(dropInstructionAt(20, 40, true)).toBe('into');
    expect(dropInstructionAt(38, 40, true)).toBe('below');
  });

  it('leaves no dead band where a child cannot go', () => {
    const instructions = Array.from({ length: 41 }, (_, offset) =>
      dropInstructionAt(offset, 40, false)
    );

    expect(new Set(instructions)).toEqual(new Set(['above', 'below']));
  });
});

describe('the drag protocol', () => {
  type Drop = { from: Ref; to: Ref; instruction: DropInstruction };

  function dragEvent(type: string, clientY = 0): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
      clientX: { value: 0 },
      clientY: { value: clientY },
      dataTransfer: {
        value: {
          setData: () => undefined,
          setDragImage: () => undefined,
          types: [],
          effectAllowed: '',
          dropEffect: '',
        },
      },
      relatedTarget: { value: null, writable: true },
    });

    return event;
  }

  function mount(height: number) {
    const scroll = document.createElement('div');
    scroll.style.overflowY = 'auto';
    const source = document.createElement('div');
    const target = document.createElement('div');
    scroll.append(source, target);
    document.body.append(scroll);
    for (const element of [source, target]) {
      element.getBoundingClientRect = () =>
        ({ top: 0, left: 0, width: 100, right: 100, height, bottom: height }) as unknown as DOMRect;
    }

    return { scroll, source, target };
  }

  afterEach(() => {
    document.dispatchEvent(dragEvent('dragend'));
    document.body.replaceChildren();
  });

  it('answers only an edge for a row that cannot take a child', () => {
    const { source, target } = mount(40);
    const list = createDragList<Ref>(refsEqual);
    const dropped: Drop[] = [];
    const cleanups = [
      list.draggable(ref('!a'), () => undefined)(source),
      list.dropTarget(ref('!b'), {
        onState: () => undefined,
        onDrop: (from, to, instruction) => dropped.push({ from, to, instruction }),
      })(target),
    ];

    source.dispatchEvent(dragEvent('dragstart'));
    target.dispatchEvent(dragEvent('dragover', 20));
    target.dispatchEvent(dragEvent('drop', 20));

    expect(dropped.map((drop) => drop.instruction)).toEqual(['below']);

    for (const cleanup of cleanups) cleanup?.();
  });

  it('ignores a target with no drag in progress, and the dragged entry itself', () => {
    const { source, target } = mount(40);
    const list = createDragList<Ref>(refsEqual);
    const dropped: Drop[] = [];
    const cleanups = [
      list.draggable(ref('!a'), () => undefined)(source),
      list.dropTarget(ref('!a'), {
        allowInto: true,
        onState: () => undefined,
        onDrop: (from, to, instruction) => dropped.push({ from, to, instruction }),
      })(target),
    ];

    target.dispatchEvent(dragEvent('drop', 20));
    expect(dropped).toEqual([]);

    source.dispatchEvent(dragEvent('dragstart'));
    target.dispatchEvent(dragEvent('drop', 20));
    expect(dropped).toEqual([]);

    for (const cleanup of cleanups) cleanup?.();
  });

  it('forgets the drag when it is dropped on itself', () => {
    const { source } = mount(40);
    const list = createDragList<Ref>(refsEqual);
    const dragging: (Ref | null)[] = [];
    const dropped: Drop[] = [];
    const cleanups = [
      list.draggable(ref('!a'), (next) => dragging.push(next))(source),
      list.dropTarget(ref('!a'), {
        allowInto: true,
        onState: () => undefined,
        onDrop: (from, to, instruction) => dropped.push({ from, to, instruction }),
      })(source),
    ];

    source.dispatchEvent(dragEvent('dragstart'));
    const over = dragEvent('dragover', 20);
    source.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    source.dispatchEvent(dragEvent('drop', 20));

    expect(dragging).toEqual([ref('!a'), null]);
    expect(dropped).toEqual([]);

    for (const cleanup of cleanups) cleanup?.();
  });

  it('forgets the drag when pointer events resume without a dragend', async () => {
    const { source } = mount(40);
    const list = createDragList<Ref>(refsEqual);
    const dragging: (Ref | null)[] = [];
    const cleanup = list.draggable(ref('!a'), (next) => dragging.push(next))(source);

    source.dispatchEvent(dragEvent('dragstart'));
    await Promise.resolve();
    // Firefox can emit a few pointer events during a native drag.
    for (let index = 0; index < 21; index += 1) {
      source.dispatchEvent(new Event('pointermove', { bubbles: true }));
    }

    expect(dragging).toEqual([ref('!a'), null]);

    cleanup?.();
  });

  it('keeps the drag when a pointer event arrives while a button is held', async () => {
    const { source } = mount(40);
    const list = createDragList<Ref>(refsEqual);
    const dragging: (Ref | null)[] = [];
    const cleanup = list.draggable(ref('!a'), (next) => dragging.push(next))(source);

    source.dispatchEvent(dragEvent('dragstart'));
    await Promise.resolve();
    source.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 1 }));

    expect(dragging).toEqual([ref('!a')]);

    cleanup?.();
  });

  it('forgets the drag when its end only reaches the document', () => {
    const { source } = mount(40);
    const list = createDragList<Ref>(refsEqual);
    const dragging: (Ref | null)[] = [];
    const cleanup = list.draggable(ref('!a'), (next) => dragging.push(next))(source);

    source.dispatchEvent(dragEvent('dragstart'));
    document.dispatchEvent(dragEvent('dragend'));

    expect(dragging).toEqual([ref('!a'), null]);
    cleanup?.();
  });

  it('forgets a drag whose source is destroyed mid-flight', () => {
    const { source, target } = mount(40);
    const list = createDragList<Ref>(refsEqual);
    const dragging: (Ref | null)[] = [];
    const dropped: Drop[] = [];
    const cleanups = [
      list.dropTarget(ref('!b'), {
        allowInto: true,
        onState: () => undefined,
        onDrop: (from, to, instruction) => dropped.push({ from, to, instruction }),
      })(target),
    ];
    const release = list.draggable(ref('!a'), (next) => dragging.push(next))(source);

    source.dispatchEvent(dragEvent('dragstart'));
    release?.();

    expect(dragging).toEqual([ref('!a'), null]);
    target.dispatchEvent(dragEvent('drop', 20));
    expect(dropped).toEqual([]);

    for (const cleanup of cleanups) cleanup?.();
  });

  it('keeps the indicator when the pointer crosses from one row to the next', () => {
    const { scroll, source, target } = mount(40);
    const list = createDragList<Ref>(refsEqual);
    const second = document.createElement('div');
    second.getBoundingClientRect = () => ({ top: 0, height: 40, bottom: 40 }) as unknown as DOMRect;
    scroll.append(second);
    const states: (DropState<Ref> | null)[] = [];
    const target2 = {
      allowInto: true,
      onState: (s: DropState<Ref> | null) => states.push(s),
      onDrop: () => undefined,
    };
    const cleanups = [
      list.draggable(ref('!a'), () => undefined)(source),
      list.dropTarget(ref('!b'), target2)(target),
      list.dropTarget(ref('!c'), target2)(second),
    ];

    source.dispatchEvent(dragEvent('dragstart'));
    target.dispatchEvent(dragEvent('dragover', 20));
    second.dispatchEvent(dragEvent('dragover', 20));
    const leave = dragEvent('dragleave');
    Object.defineProperty(leave, 'relatedTarget', { value: second });
    target.dispatchEvent(leave);

    expect(states.at(-1)).toEqual({ item: ref('!c'), instruction: 'into' });

    for (const cleanup of cleanups) cleanup?.();
  });

  it('does not let a drag in one list reach the rows of another', () => {
    const { source, target } = mount(40);
    const rail = createDragList<Ref>(refsEqual);
    const lobby = createDragList<string>((left, right) => left === right);
    const states: (DropState<string> | null)[] = [];
    const dropped: string[] = [];
    const cleanups = [
      rail.draggable(ref('!a'), () => undefined)(source),
      lobby.dropTarget('!b', {
        onState: (state) => states.push(state),
        onDrop: (from) => dropped.push(from),
      })(target),
    ];

    source.dispatchEvent(dragEvent('dragstart'));
    target.dispatchEvent(dragEvent('dragover', 20));
    target.dispatchEvent(dragEvent('drop', 20));

    expect(states).toEqual([]);
    expect(dropped).toEqual([]);

    for (const cleanup of cleanups) cleanup?.();
  });
});
