<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { on } from 'svelte/events';

  import { MOTION_MS, motionMs } from '#lib/ui/motion.js';
  import { Velocity } from '#lib/ui/velocity.js';

  import DialogFrame from './DialogFrame.svelte';

  interface Props {
    open?: boolean;
    label: string;
    closeLabel: string;
    handleColor?: string;
    handleOpacity?: number;
    transparent?: boolean;
    background?: string;
    contentInset?: boolean;
    fullHeight?: boolean;
    expandable?: boolean;
    ownsBack?: boolean;
    onOpenChange?: (open: boolean) => void;
    onOpenAutoFocus?: (event: Event) => void;
    children: Snippet;
  }

  let {
    open = $bindable(false),
    transparent,
    label,
    closeLabel,
    handleColor = 'var(--surface-on-container)',
    handleOpacity = 0.45,
    background,
    contentInset = true,
    fullHeight = false,
    expandable = false,
    ownsBack = false,
    onOpenChange,
    onOpenAutoFocus,
    children,
  }: Props = $props();
  let pointerId = $state<number | null>(null);
  let startY = 0;
  const velocityY = new Velocity();
  let dragOffset = $state(0);
  let dragDelta = 0;
  let expanded = $state(false);
  let liftedHeight = $state<number | null>(null);
  let dismissing = $state(false);
  let body = $state<HTMLElement | null>(null);
  let suppressClick = false;
  let touchDragging = $state(false);
  const dismissVelocity = 0.3;
  const dismissShare = 0.3;
  const NO_DRAG =
    '[data-sheet-no-drag], input, textarea, select, [contenteditable="true"], .slider';

  $effect(() => {
    // Closing from the outside unmounts the handle mid-drag, so `endDrag` never
    // runs and the next open would render pushed down.
    if (!open) {
      pointerId = null;
      dragOffset = 0;
      liftedHeight = null;
      expanded = false;
    } else {
      dismissing = false;
    }
  });

  function close(): void {
    // Left set, this transform reopens the sheet already pushed off screen.
    dragOffset = 0;
    open = false;
    onOpenChange?.(false);
  }

  function sheetHeight(): number {
    return Math.max(body?.closest('.dialog-content')?.getBoundingClientRect().height ?? 0, 1);
  }

  function dismiss(): void {
    const duration = motionMs(MOTION_MS.fast);
    if (duration === 0) {
      close();
      return;
    }
    dismissing = true;
    window.setTimeout(close, duration);
  }

  function startDrag(event: PointerEvent): void {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pointerId = event.pointerId;
    startY = event.clientY;
    velocityY.reset(event.clientY, event.timeStamp);
    dragOffset = 0;
    dragDelta = 0;
    suppressClick = false;
  }

  function drag(event: PointerEvent): void {
    if (pointerId !== event.pointerId) return;
    velocityY.track(event.clientY, event.timeStamp);
    dragDelta = event.clientY - startY;
    dragOffset = Math.max(0, dragDelta);
    if (dragOffset <= 0 && !(canExpand() && dragDelta < 0)) return;
    suppressClick = true;
    const target = event.currentTarget;
    if (target instanceof HTMLElement && !target.hasPointerCapture(event.pointerId)) {
      target.setPointerCapture(event.pointerId);
    }
  }

  function startContentDrag(event: PointerEvent): void {
    if (event.pointerType === 'touch') return;
    if (event.target instanceof Element && event.target.closest(NO_DRAG)) return;
    startDrag(event);
  }

  function scrolledAway(from: Element | null, boundary: Element): boolean {
    for (let element = from; element; element = element.parentElement) {
      const { overflowY, flexDirection, flexWrap } = getComputedStyle(element);
      const reversed =
        flexDirection === 'column-reverse' ||
        (flexDirection.startsWith('row') && flexWrap === 'wrap-reverse');
      if (
        (overflowY === 'auto' || overflowY === 'scroll') &&
        element.scrollHeight > element.clientHeight &&
        (reversed
          ? element.scrollTop > element.clientHeight - element.scrollHeight + 1
          : element.scrollTop > 0)
      ) {
        return true;
      }
      if (element === boundary) return false;
    }
    return false;
  }

  function canExpand(): boolean {
    return expandable && !expanded;
  }

  function settle(moved: number, velocity: number): void {
    const threshold = sheetHeight() * dismissShare;
    if (moved < 0) {
      if (canExpand() && (-moved >= threshold || velocity <= -dismissVelocity)) expanded = true;
      dragOffset = 0;
    } else if (moved >= threshold || velocity >= dismissVelocity) {
      if (expanded) {
        expanded = false;
        dragOffset = 0;
      } else dismiss();
    } else dragOffset = 0;
  }

  const swipeToDismiss: Attachment<HTMLElement> = (node) => {
    let claimable = false;
    let originX = 0;
    let originY = 0;
    let moved = 0;
    let startHeight = 0;
    const velocity = new Velocity();

    function start(event: TouchEvent): void {
      const touch = event.touches.item(0);
      const sheet = node.closest('.dialog-content');
      touchDragging = false;
      suppressClick = false;
      claimable =
        event.touches.length === 1 &&
        touch !== null &&
        sheet !== null &&
        !(event.target instanceof Element && event.target.closest(NO_DRAG)) &&
        !window.getSelection()?.toString() &&
        !scrolledAway(event.target instanceof Element ? event.target : null, sheet);
      if (!touch) return;
      originX = touch.clientX;
      originY = touch.clientY;
      velocity.reset(touch.clientY, event.timeStamp);
      moved = 0;
    }

    function move(event: TouchEvent): void {
      const touch = event.touches.item(0);
      if (!claimable || !touch) return;
      const deltaY = touch.clientY - originY;
      if (!touchDragging) {
        const up = deltaY < 0 && canExpand();
        if ((deltaY <= 0 && !up) || Math.abs(touch.clientX - originX) > Math.abs(deltaY)) {
          claimable = false;
          return;
        }
        touchDragging = true;
        suppressClick = true;
        const sheet = node.closest('.dialog-content');
        startHeight = sheetHeight();
        const max = sheet ? Number.parseFloat(getComputedStyle(sheet).maxHeight) : Number.NaN;
        // Grown to full height once and pushed back down, so following the finger moves the
        // sheet without laying out its content (animated emotes included) on every frame.
        liftedHeight = up && Number.isFinite(max) && max > startHeight ? max : null;
      }
      event.preventDefault();
      velocity.track(touch.clientY, event.timeStamp);
      moved = deltaY;
      const lift = liftedHeight === null ? 0 : liftedHeight - startHeight;
      dragOffset = Math.max(0, lift + Math.max(deltaY, -lift));
    }

    function end(): void {
      claimable = false;
      if (!touchDragging) return;
      touchDragging = false;
      liftedHeight = null;
      settle(moved, velocity.value);
    }

    const offs = [
      on(node, 'touchstart', start, { passive: true }),
      on(node, 'touchmove', move, { passive: false }),
      on(node, 'touchend', end),
      on(node, 'touchcancel', end),
    ];
    return () => {
      for (const off of offs) off();
    };
  };

  function contentClick(event: MouseEvent): void {
    if (!suppressClick) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClick = false;
  }

  function endDrag(event: PointerEvent): void {
    if (pointerId !== event.pointerId) return;
    velocityY.track(event.clientY, event.timeStamp);
    pointerId = null;
    settle(dragDelta, velocityY.value);
  }

  function handleClick(event: MouseEvent): void {
    if (suppressClick) {
      event.preventDefault();
      suppressClick = false;
      return;
    }
    dismiss();
  }
</script>

<DialogFrame
  bind:open
  variant="sheet"
  {ownsBack}
  {label}
  contentClass={
    pointerId !== null || touchDragging
      ? 'sheet-dragging'
      : dismissing
        ? 'sheet-dismissing'
        : 'sheet-settling'
  }
  contentStyle={`${transparent ? 'border-color: transparent; box-shadow: none;' : ''} ${background || transparent ? `background: ${transparent ? 'transparent' : background};` : ''} ${fullHeight || expanded ? 'height: calc(100dvh - var(--safe-top) - var(--keyboard-overlap) - var(--space-300) * 2);' : liftedHeight !== null ? `height: ${String(liftedHeight)}px;` : ''} transform: translateY(${dismissing ? '100%' : `${String(dragOffset)}px`})`}
  {onOpenChange}
  {onOpenAutoFocus}
>
  <div
    bind:this={body}
    data-sable="bottom-sheet"
    class={[
      'sheet-body',
      {
        'content-inset': contentInset,
        expanded: expanded || liftedHeight !== null,
        collapsed: expandable && !expanded,
      },
    ]}
    role="presentation"
    onclickcapture={contentClick}
    onpointerdown={startContentDrag}
    onpointermove={drag}
    onpointerup={endDrag}
    onpointercancel={endDrag}
    {@attach swipeToDismiss}
  >
    {@render children()}
  </div>
  <div
    class="bottom-sheet-grip"
    role="presentation"
    onpointerdown={startDrag}
    onpointermove={drag}
    onpointerup={endDrag}
    onpointercancel={endDrag}
  >
    <button class="bottom-sheet-handle" type="button" aria-label={closeLabel} onclick={handleClick}>
      <span
        class="bottom-sheet-pill"
        aria-hidden="true"
        style:background={transparent ? 'transparent' : handleColor}
        style:opacity={handleOpacity}
      ></span>
    </button>
  </div>
</DialogFrame>

<style>
  /* Above sticky headers (z-index 1) in sheet content. */
  :global(.bottom-sheet-grip) {
    display: grid;
    height: var(--control-height-large);
    /* stylelint-disable-next-line csstools/use-logical -- centred, so the same in both directions */
    left: 50%;
    place-items: center;
    position: absolute;
    top: 0;
    touch-action: none;
    transform: translateX(-50%);
    width: 100%;
    z-index: 3;
  }

  :global(.bottom-sheet-handle) {
    background: transparent;
    border: 0;
    border-radius: var(--radius-pill);
    cursor: grab;
    display: grid;
    height: 100%;
    padding: 0;
    place-items: center;
    width: 4rem;
  }

  :global(.bottom-sheet-handle):active {
    cursor: grabbing;
  }

  :global(.bottom-sheet-pill) {
    background: var(--surface-var-container);
    border-radius: var(--radius-pill);
    display: block;
    height: 0.25rem;
    opacity: 0.45;
    width: 2.5rem;
  }

  :global(.bottom-sheet-handle):focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring);
    outline-offset: var(--focus-ring-offset);
  }

  .sheet-body {
    display: flex;
    flex-direction: column;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-bottom: var(--sheet-inset-bottom);
    position: relative;
  }

  .content-inset {
    padding: var(--control-height-large) 0 calc(var(--space-400) + var(--sheet-inset-bottom));
  }

  .sheet-body:has(> :global([data-inset-owner~='bottom'])) {
    padding-bottom: 0;
  }

  .content-inset:has(> :global([data-inset-owner~='bottom'])) {
    padding-bottom: var(--space-400);
  }

  .expanded {
    height: 100%;
  }

  .expanded > :global(*) {
    flex: 1 1 0;
    min-height: 0;
  }
</style>
