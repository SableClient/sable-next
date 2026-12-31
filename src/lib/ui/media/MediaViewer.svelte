<script module lang="ts">
  const lensSettings = $state({ zoom: 2, size: 192 });
</script>

<script lang="ts">
  import { clamp } from '#lib/clamp.js';
  import { matchesAppLayout } from '#lib/ui/app-layout.svelte.js';
  import { mediaEvents } from '#lib/ui/media-events.js';
  import { Velocity } from '#lib/ui/velocity.js';
  import { Dialog } from 'bits-ui';
  import { SvelteMap } from 'svelte/reactivity';
  import { flushSync, onDestroy, tick, untrack } from 'svelte';
  import { useCoreClient } from '#lib/core/context.js';
  import { i18n } from '#lib/i18n.js';
  import { holdOverlayBack } from '#lib/platform/overlay-back.svelte.js';
  import { preferences } from '#lib/settings/preferences.svelte.js';
  import { isEncryptedMedia } from '#lib/ui/media-url.js';
  import { mediaProgress } from '#lib/ui/media-progress.svelte.js';
  import ImageSpoilerControl from '#lib/ui/ImageSpoilerControl.svelte';
  import { clampPan, panTowards, pinchSpan, type Vector2 } from '#lib/ui/pan-clamp.js';
  import { cursorAnchor, type CursorAnchor } from '#lib/ui/cursor-anchor.js';
  import { mouseContextMenu } from '#lib/ui/long-press.svelte.js';
  import { pixelatedImage } from '#lib/ui/pixelated.js';
  import { wheelZoomFactor } from '#lib/ui/wheel-zoom.js';
  import { isComposingKey, isEditableTarget } from '#lib/ui/shortcuts/binding.js';
  import {
    AXIS_LOCK_THRESHOLD,
    SWIPE_THRESHOLD,
    VELOCITY_THRESHOLD,
  } from '#lib/ui/swipe-gesture.js';
  import { sharesNatively, supportsPhotoLibrary } from '#lib/platform/files.js';
  import { isElectron } from '#lib/platform/electron.js';
  import { setSystemBarsHidden } from '#lib/platform/system-bars.js';
  import ActionMenu from '#lib/ui/primitives/ActionMenu.svelte';
  import ActionMenuItem from '#lib/ui/primitives/ActionMenuItem.svelte';
  import ActionMenuSeparator from '#lib/ui/primitives/ActionMenuSeparator.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import XIcon from 'phosphor-svelte/lib/XIcon';
  import DownloadSimpleIcon from 'phosphor-svelte/lib/DownloadSimpleIcon';
  import CopyIcon from 'phosphor-svelte/lib/CopyIcon';
  import ShareNetworkIcon from 'phosphor-svelte/lib/ShareNetworkIcon';
  import PdfViewer from '#lib/ui/PdfViewer.svelte';
  import { overlayLayer } from '#lib/ui/overlay-layer.js';
  import { MediaViewerActions } from './media-viewer-actions';
  import { spoilerVisibility, spoilerVisibilityKey } from './spoiler-visibility.svelte.js';
  import { MediaViewerResource } from './media-viewer-resource.svelte';
  import MediaViewerNavButton from './MediaViewerNavButton.svelte';
  import MediaViewerPending from './MediaViewerPending.svelte';
  import MediaViewerPlayer from './MediaViewerPlayer.svelte';
  import type { MediaItem } from './media-viewer-types';
  import CaretLeftIcon from 'phosphor-svelte/lib/CaretLeftIcon';
  import CaretRightIcon from 'phosphor-svelte/lib/CaretRightIcon';
  import ImagesIcon from 'phosphor-svelte/lib/ImagesIcon';
  import FileArrowDownIcon from 'phosphor-svelte/lib/FileArrowDownIcon';
  import ArrowClockwiseIcon from 'phosphor-svelte/lib/ArrowClockwiseIcon';
  import ChatCenteredTextIcon from 'phosphor-svelte/lib/ChatCenteredTextIcon';
  import DotsThreeIcon from 'phosphor-svelte/lib/DotsThreeIcon';
  import SquaresFourIcon from 'phosphor-svelte/lib/SquaresFourIcon';
  import ImageSquareIcon from 'phosphor-svelte/lib/ImageSquareIcon';
  import MinusIcon from 'phosphor-svelte/lib/MinusIcon';
  import PlusIcon from 'phosphor-svelte/lib/PlusIcon';
  import ArrowCounterClockwiseIcon from 'phosphor-svelte/lib/ArrowCounterClockwiseIcon';
  import EyeIcon from 'phosphor-svelte/lib/EyeIcon';
  import EyeSlashIcon from 'phosphor-svelte/lib/EyeSlashIcon';
  import { MediaViewerView } from './media-viewer-view.svelte.js';
  import { mediaViewerState } from './media-viewer-state.svelte.js';

  const items = $derived(mediaViewerState.items);
  const selectedEventId = $derived(mediaViewerState.eventId);
  const onClose = () => mediaViewerState.close();
  let opener: { element: HTMLElement; focusVisible: boolean } | undefined;
  const onJump = $derived(
    mediaViewerState.onJump ? (eventId: string) => mediaViewerState.jump(eventId) : undefined
  );

  const core = useCoreClient();
  holdOverlayBack(
    () => item !== undefined,
    () => onClose()
  );
  const index = $derived(items.findIndex((item) => item.eventId === selectedEventId));
  let item = $derived<MediaItem | undefined>(items[index]);
  let spoiler = $derived(item?.kind === 'image' || item?.kind === 'video' ? item.spoiler : null);
  let spoilerKey = $derived(spoilerVisibilityKey(item?.eventId, item?.source, spoiler));
  let spoilerHidden = $derived(spoilerVisibility.get(spoilerKey) ?? spoiler !== null);
  let source = $derived(spoilerHidden && item?.kind === 'video' ? null : (item?.source ?? null));
  let mime = $derived(item?.mime ?? null);
  let fileName = $derived(
    item === undefined ? '' : item.kind === 'sticker' ? item.body : item.filename
  );
  let mediaLabel = $derived(
    item === undefined ? '' : item.kind === 'sticker' ? item.body : (item.caption ?? item.filename)
  );
  let description = $derived(item?.kind === 'image' && !spoilerHidden ? item.alt : null);
  let visibleLabel = $derived(
    spoilerHidden ? i18n.t('composer.spoiler') : mediaLabel || i18n.t('viewer.untitled')
  );
  const resource = new MediaViewerResource(core);
  let url = $derived(resource.url);
  const mediaActions = new MediaViewerActions(
    () => ({ url, item, fileName }),
    () => ({
      copying: i18n.t('viewer.copyingImage'),
      copied: i18n.t('viewer.imageCopied'),
      copyFailed: i18n.t('viewer.copyFailed'),
      copyInterrupted: i18n.t('viewer.copyInterrupted'),
      saved: i18n.t('viewer.saved'),
      saveFailed: i18n.t('errors.actionFailed'),
    })
  );
  const loading = mediaProgress(core, () => (!url && !failed ? source : null));
  let preview = $derived(
    item?.kind === 'image' && (item.thumbnail !== null || !isEncryptedMedia(item.source))
      ? item
      : null
  );
  let failed = $derived(resource.failed);
  let view = $derived.by(() => {
    void source;
    return new MediaViewerView(
      untrack(() =>
        item?.kind === 'image' || item?.kind === 'sticker'
          ? pixelatedImage(preferences.pixelatedImages, item.width, item.height)
          : false
      )
    );
  });
  let canSaveToPhotos = $state(false);
  let stageEl: HTMLElement | null = $state(null);
  let imageEl: HTMLImageElement | null = $state(null);
  let dragging = $state(false);
  let instant = $state(false);
  let imageMenuOpen = $state(false);
  let imageMenuAnchor = $state.raw<CursorAnchor | null>(null);
  let zoomInput = $state('100');
  let swipeX = $state(0);
  let swipeY = $state(0);
  let chromeHidden = $state(false);
  let tap: { pointerId: number; x: number; y: number } | null = null;
  let backdropPress: { pointerId: number; x: number; y: number } | null = null;
  let tapTimer: ReturnType<typeof setTimeout> | undefined;
  let swipe: {
    pointerId: number;
    startX: number;
    startY: number;
    velocityY: Velocity;
    axis: 'pending' | 'horizontal' | 'vertical';
  } | null = null;
  const touches = new SvelteMap<number, { x: number; y: number }>();
  let pinchDistance = 0;
  let pinchZoom = 1;
  let pinchCenter: Vector2 | null = null;
  let panPointerId: number | null = null;
  let panOrigin: Vector2 = { x: 0, y: 0 };
  let panStartPointer: Vector2 = { x: 0, y: 0 };
  let lens = $state<{
    pointerId: number;
    x: number;
    y: number;
    stage: DOMRect;
    image: DOMRect;
  } | null>(null);
  let isImage = $derived(item?.kind === 'image' || item?.kind === 'sticker');
  let isPdf = $derived(item?.kind === 'file');
  let downloadLabel = $derived(
    mediaActions.savesToPhotos
      ? i18n.t('viewer.saveToPhotos')
      : item?.kind === 'video'
        ? i18n.t('viewer.downloadVideo')
        : item?.kind === 'audio'
          ? i18n.t('viewer.downloadAudio')
          : i18n.t('viewer.downloadImage')
  );

  function clampCurrentPan(next: Vector2): Vector2 {
    if (!stageEl || !imageEl) return next;
    return clampPan(next, stageEl.getBoundingClientRect(), imageEl.getBoundingClientRect());
  }

  function refitOnResize(stage: HTMLElement): () => void {
    const observer = new ResizeObserver(() => {
      if (view.fitsWindow && isImage) fitToStage();
    });
    observer.observe(stage);
    return () => {
      observer.disconnect();
    };
  }

  $effect(() => {
    if (item === undefined) onClose();
  });

  $effect(() => {
    if (!chromeHidden) return;
    setSystemBarsHidden(true);
    return () => {
      setSystemBarsHidden(false);
    };
  });

  $effect(() => {
    return resource.load(source, mime);
  });

  onDestroy(() => {
    resource.dispose();
    clearTimeout(tapTimer);
  });

  $effect(() => {
    let active = true;
    void supportsPhotoLibrary().then((supported) => {
      if (active) canSaveToPhotos = supported;
    });
    return () => {
      active = false;
    };
  });

  function previous(): void {
    if (index > 0) mediaViewerState.eventId = items[index - 1].eventId;
  }

  function next(): void {
    if (index < items.length - 1) mediaViewerState.eventId = items[index + 1].eventId;
  }

  const MIN_ZOOM = 0.1;
  const ZOOM_STEP = 0.2;
  const LENS_MIN_ZOOM = 1.25;
  const LENS_MAX_ZOOM = 16;
  const LENS_MIN_SIZE = 96;
  const LENS_MAX_SIZE = 640;
  let minZoom = $derived(isImage ? Math.min(MIN_ZOOM, view.fitRatio) : MIN_ZOOM);
  let maxZoom = $derived(isPdf ? 5 : 500);
  let pdfAnchor = $state.raw<Vector2 | null>(null);
  let pannable = $derived(view.zoom > view.fitRatio * 1.001 || view.rotation % 360 !== 0);

  function applyZoom(next: number): void {
    view.zoom = clamp(next, minZoom, maxZoom);
    void reclampPan();
  }

  function setZoom(next: number, anchor: Vector2 | null = null): void {
    pdfAnchor = anchor;
    view.fitsWindow = false;
    applyZoom(next);
  }

  function fitZoom(): number {
    if (!stageEl || !imageEl?.naturalWidth || !imageEl.naturalHeight) return 1;
    const style = getComputedStyle(stageEl);
    const width =
      stageEl.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const height =
      stageEl.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    if (!(width > 0 && height > 0)) return view.fitRatio;
    return Math.min(width / imageEl.naturalWidth, height / imageEl.naturalHeight, 1);
  }

  function fitToStage(): void {
    view.fitRatio = fitZoom();
    instant = true;
    applyZoom(view.fitRatio);
    flushSync();
    if (imageEl) void getComputedStyle(imageEl).transform;
    instant = false;
  }

  function onImageLoad(): void {
    fitToStage();
    view.imageReady = true;
  }

  function rotateBy(degrees: number): void {
    view.rotation += degrees;
    void reclampPan();
  }

  async function reclampPan(): Promise<void> {
    await tick();
    view.pan = pannable ? clampCurrentPan(view.pan) : { x: 0, y: 0 };
  }

  const PAN_STEP = 40;

  function panBy(dx: number, dy: number): void {
    view.pan = clampCurrentPan({ x: view.pan.x + dx, y: view.pan.y + dy });
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || imageMenuOpen || isEditableTarget(event.target)) return;
    if (event.key === 'Escape') onClose();
    if (
      isImage &&
      !spoilerHidden &&
      (event.ctrlKey || event.metaKey) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === 'c' &&
      (window.getSelection()?.isCollapsed ?? true)
    ) {
      event.preventDefault();
      return void mediaActions.copyImage();
    }
    if (isImage && !spoilerHidden && pannable) {
      if (event.key === 'ArrowLeft') return panBy(PAN_STEP, 0);
      if (event.key === 'ArrowRight') return panBy(-PAN_STEP, 0);
      if (event.key === 'ArrowUp') return panBy(0, PAN_STEP);
      if (event.key === 'ArrowDown') return panBy(0, -PAN_STEP);
    }
    if (isPdf && view.pdfPages > 1) {
      if (event.key === 'PageDown')
        return void (view.pdfPage = Math.min(view.pdfPages, view.pdfPage + 1));
      if (event.key === 'PageUp') return void (view.pdfPage = Math.max(1, view.pdfPage - 1));
      if (event.key === 'Home') return void (view.pdfPage = 1);
      if (event.key === 'End') return void (view.pdfPage = view.pdfPages);
    }
    if (event.key === 'ArrowLeft') previous();
    if (event.key === 'ArrowRight') next();
    if (event.key === '+' || event.key === '=') setZoom(view.zoom * (1 + ZOOM_STEP));
    if (event.key === '-') setZoom(view.zoom / (1 + ZOOM_STEP));
  }

  function zoomTowards(event: { clientX: number; clientY: number }, next: number): void {
    const target = clamp(next, minZoom, maxZoom);
    if (stageEl) {
      view.pan = panTowards(
        view.pan,
        stageEl.getBoundingClientRect(),
        { x: event.clientX, y: event.clientY },
        view.zoom,
        target
      );
    }
    setZoom(target);
  }

  function handleWheel(event: WheelEvent): void {
    if (isPdf) {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      setZoom(view.zoom * wheelZoomFactor(event, event.deltaY, window.innerHeight), {
        x: event.clientX,
        y: event.clientY,
      });
      return;
    }
    if (!isImage || spoilerHidden) return;
    event.preventDefault();
    const delta = lens ? event.deltaY || event.deltaX : event.deltaY;
    const factor = wheelZoomFactor(event, delta, window.innerHeight);
    if (lens) {
      if (event.shiftKey) {
        lensSettings.size = clamp(lensSettings.size * factor, LENS_MIN_SIZE, LENS_MAX_SIZE);
      } else {
        lensSettings.zoom = clamp(lensSettings.zoom * factor, LENS_MIN_ZOOM, LENS_MAX_ZOOM);
      }
      return;
    }
    zoomTowards(event, view.zoom * factor);
  }

  const DOUBLE_TAP_MS = 300;
  const TAP_DEBOUNCE_MS = 30;
  let lastTap = 0;

  function handleDoubleTap(event: PointerEvent): boolean {
    if (touches.size > 0) return false;

    const now = Date.now();
    const elapsed = now - lastTap;
    if (elapsed >= DOUBLE_TAP_MS || elapsed <= TAP_DEBOUNCE_MS) {
      lastTap = now;
      return false;
    }

    lastTap = 0;
    if (pannable || view.pan.x !== 0 || view.pan.y !== 0) {
      view.pan = { x: 0, y: 0 };
      view.fitsWindow = true;
      fitToStage();
      return true;
    }
    zoomTowards(event, view.fitRatio * 2);
    return true;
  }

  function distance(): number {
    return pinchSpan(touches.values())?.distance ?? 0;
  }

  function center(): Vector2 | null {
    return pinchSpan(touches.values())?.center ?? null;
  }

  function toggleFileZoom(event: MouseEvent): void {
    if (!isPdf || event.button !== 0 || event.target instanceof HTMLButtonElement) return;
    setZoom(view.zoom === 1 ? 2 : 1, { x: event.clientX, y: event.clientY });
  }

  function startPan(event: PointerEvent): void {
    backdropPress =
      event.target === stageEl &&
      event.pointerType === 'mouse' &&
      event.button === 0 &&
      !imageMenuOpen &&
      matchesAppLayout()
        ? { pointerId: event.pointerId, x: event.clientX, y: event.clientY }
        : null;
    if (!isImage || spoilerHidden) return;
    if (event.button !== 0) return;
    clearTimeout(tapTimer);
    if (!backdropPress && handleDoubleTap(event)) return;
    if (
      event.pointerType === 'mouse' &&
      stageEl &&
      imageEl &&
      event.target === imageEl &&
      !pannable
    ) {
      lens = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        stage: stageEl.getBoundingClientRect(),
        image: imageEl.getBoundingClientRect(),
      };
      return;
    }
    if (event.pointerType === 'touch') {
      tap =
        touches.size === 0 && !(event.target instanceof Element && event.target.closest('button'))
          ? { pointerId: event.pointerId, x: event.clientX, y: event.clientY }
          : null;
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (touches.size === 2) {
        pinchDistance = distance();
        pinchZoom = view.zoom;
        pinchCenter = center();
        panPointerId = null;
        dragging = true;
        endSwipe();
        return;
      }
      if (touches.size > 1) return;
      if (!pannable) {
        swipe = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          velocityY: new Velocity(),
          axis: 'pending',
        };
      }
    }
    if (panPointerId !== null) return;
    panPointerId = event.pointerId;
    panOrigin = { ...view.pan };
    panStartPointer = { x: event.clientX, y: event.clientY };
    dragging = true;
  }

  function movePan(event: PointerEvent): void {
    if (
      backdropPress?.pointerId === event.pointerId &&
      Math.hypot(event.clientX - backdropPress.x, event.clientY - backdropPress.y) >
        AXIS_LOCK_THRESHOLD
    ) {
      backdropPress = null;
    }
    if (lens?.pointerId === event.pointerId) {
      lens.x = event.clientX;
      lens.y = event.clientY;
      return;
    }
    if (!isImage) return;
    if (
      tap?.pointerId === event.pointerId &&
      Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > AXIS_LOCK_THRESHOLD
    ) {
      tap = null;
    }
    if (event.pointerType === 'touch' && touches.has(event.pointerId)) {
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (touches.size === 2 && pinchDistance > 0) {
        trackPinchZoom();
        return;
      }
    }
    if (swipe?.pointerId === event.pointerId) {
      trackSwipe(event);
      return;
    }
    if (panPointerId !== event.pointerId) return;
    view.pan = clampCurrentPan({
      x: panOrigin.x + (event.clientX - panStartPointer.x),
      y: panOrigin.y + (event.clientY - panStartPointer.y),
    });
  }

  function trackSwipe(event: PointerEvent): void {
    if (!swipe) return;
    const dx = event.clientX - swipe.startX;
    const dy = event.clientY - swipe.startY;
    if (swipe.axis === 'pending') {
      if (Math.abs(dx) > AXIS_LOCK_THRESHOLD || Math.abs(dy) > AXIS_LOCK_THRESHOLD) {
        swipe.axis = Math.abs(dx) > Math.abs(dy) ? 'horizontal' : 'vertical';
      }
    }
    swipe.velocityY.track(event.clientY, event.timeStamp);
    if (swipe.axis === 'vertical') swipeY = dy;
    if (swipe.axis === 'horizontal') swipeX = dx;
  }

  function trackPinchZoom() {
    const newPinchCenter = center();
    if (newPinchCenter) {
      const nextZoom = pinchZoom * (distance() / pinchDistance);
      zoomTowards({ clientX: newPinchCenter.x, clientY: newPinchCenter.y }, nextZoom);
    }
    if (newPinchCenter && pinchCenter) {
      view.pan = clampCurrentPan({
        x: view.pan.x + (newPinchCenter.x - pinchCenter.x),
        y: view.pan.y + (newPinchCenter.y - pinchCenter.y),
      });
    }
    pinchCenter = newPinchCenter;
  }

  function endSwipe(): void {
    swipe = null;
    swipeX = 0;
    swipeY = 0;
  }

  function releaseSwipe(pointerId: number): boolean {
    if (swipe?.pointerId !== pointerId) return false;
    const { axis, velocityY } = swipe;
    const settled = { x: swipeX, y: swipeY };
    endSwipe();
    if (axis === 'vertical') {
      const travelled = Math.abs(settled.y);
      const flicked =
        Math.abs(velocityY.value) > VELOCITY_THRESHOLD && travelled > SWIPE_THRESHOLD / 2;
      if (travelled > SWIPE_THRESHOLD || flicked) {
        onClose();
        return true;
      }
    }
    if (axis === 'horizontal' && Math.abs(settled.x) > SWIPE_THRESHOLD) {
      if (settled.x > 0) previous();
      else next();
    }
    return true;
  }

  function endPan(event: PointerEvent): void {
    if (backdropPress?.pointerId === event.pointerId) {
      backdropPress = null;
      if (event.type === 'pointerup' && event.target === stageEl) {
        onClose();
        return;
      }
    }
    if (lens?.pointerId === event.pointerId) lens = null;
    if (!isImage) return;
    if (tap?.pointerId === event.pointerId) {
      if (event.type === 'pointerup') {
        tapTimer = setTimeout(() => {
          chromeHidden = !chromeHidden;
        }, DOUBLE_TAP_MS);
      }
      tap = null;
    }
    releaseSwipe(event.pointerId);
    touches.delete(event.pointerId);
    if (touches.size < 2) pinchDistance = 0;
    if (panPointerId === event.pointerId) panPointerId = null;
    if (panPointerId === null && touches.size === 0) dragging = false;
  }

  function beginZoomEdit(): void {
    zoomInput = String(Math.round(view.zoom * 100));
    view.editingZoom = true;
  }

  function commitZoomEdit(): void {
    const next = Number.parseInt(zoomInput, 10);
    if (!Number.isNaN(next)) setZoom(next / 100);
    view.editingZoom = false;
  }

  const nativeShare = sharesNatively();
  const canShare = nativeShare || typeof navigator.share === 'function';

  function openImageMenu(event: MouseEvent): void {
    event.preventDefault();
    imageMenuAnchor = cursorAnchor(event);
    imageMenuOpen = true;
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if item}
  <Dialog.Root
    open
    onOpenChange={(open: boolean) => {
      if (!open) onClose();
    }}
  >
    <Dialog.Portal>
      <Dialog.Content
        class={chromeHidden ? 'viewer immersive' : 'viewer'}
        {...overlayLayer()}
        style={`height: calc(100dvh - var(--titlebar-height)); inset: var(--titlebar-height) 0 0; opacity: ${String(1 - Math.min(0.75, Math.abs(swipeY) / 400))}; position: fixed; width: 100vw;`}
        aria-label={i18n.t('viewer.title')}
        onOpenAutoFocus={() => {
          const active = document.activeElement;
          opener =
            active instanceof HTMLElement
              ? { element: active, focusVisible: active.matches(':focus-visible') }
              : undefined;
        }}
        onCloseAutoFocus={(event: Event) => {
          if (!opener?.element.isConnected) return;
          event.preventDefault();
          opener.element.focus({ preventScroll: true, focusVisible: opener.focusVisible });
        }}
        onEscapeKeydown={(event: KeyboardEvent) => {
          if (!view.editingZoom) return;
          event.preventDefault();
          view.editingZoom = false;
        }}
        onInteractOutside={(event: PointerEvent) => {
          if (event.target instanceof Element && event.target.closest('.titlebar')) {
            event.preventDefault();
          }
        }}
      >
        <header class={['toolbar', { 'chrome-hidden': chromeHidden }]}>
          <div class="heading">
            <strong>{item.sender}</strong>
            <Tooltip label={visibleLabel}>
              {#snippet trigger({ props })}
                <span {...props}>
                  {i18n.t('viewer.position', { index: index + 1, total: items.length })} · {visibleLabel}
                </span>
              {/snippet}
            </Tooltip>
          </div>
          <div class="actions">
            {#if isImage || isPdf}
              <div class="zoom-controls">
                {#if isImage && view.fitRatio !== 1 && view.zoom !== 1}
                  <IconButton
                    label={i18n.t('viewer.originalSize')}
                    size="small"
                    variant="ghost"
                    onclick={() => setZoom(1)}
                  >
                    <ImageSquareIcon />
                  </IconButton>
                {/if}
                <IconButton
                  label={i18n.t('viewer.zoomOut')}
                  size="small"
                  variant="ghost"
                  onclick={() => setZoom(view.zoom / (1 + ZOOM_STEP))}
                >
                  <MinusIcon />
                </IconButton>
                {#if view.editingZoom}
                  <span class="zoom-level">
                    <!-- svelte-ignore a11y_autofocus -->
                    <input
                      type="text"
                      inputmode="numeric"
                      aria-label={i18n.t('viewer.setZoom')}
                      autofocus
                      bind:value={zoomInput}
                      onblur={commitZoomEdit}
                      onkeydown={(event) => {
                        if (event.key === 'Enter' && !isComposingKey(event)) commitZoomEdit();
                      }}
                    />%
                  </span>
                {:else}
                  {const zoomLabel = $derived(i18n.t('viewer.setZoom'))}
                  <Tooltip label={zoomLabel}>
                    {#snippet trigger({ props })}
                      <button {...props} class="zoom-level" type="button" onclick={beginZoomEdit}>
                        {Math.round(view.zoom * 100)}%
                      </button>
                    {/snippet}
                  </Tooltip>
                {/if}
                <IconButton
                  label={i18n.t('viewer.zoomIn')}
                  size="small"
                  variant="ghost"
                  onclick={() => setZoom(view.zoom * (1 + ZOOM_STEP))}
                >
                  <PlusIcon />
                </IconButton>
              </div>
            {/if}
            {#if canShare}
              <IconButton
                label={i18n.t('common.share')}
                size="medium"
                variant="ghost"
                onclick={(event) => {
                  void mediaActions.share(event.currentTarget, nativeShare);
                }}
              >
                <ShareNetworkIcon />
              </IconButton>
            {:else if isElectron() && isImage}
              <IconButton
                label={i18n.t('viewer.copyImage')}
                size="medium"
                variant="ghost"
                onclick={() => void mediaActions.copyImage()}
              >
                <CopyIcon />
              </IconButton>
            {/if}
            <IconButton
              label={downloadLabel}
              size="medium"
              variant="ghost"
              onclick={() => void mediaActions.save()}
            >
              <DownloadSimpleIcon />
            </IconButton>
            {#if isImage || isPdf || onJump || (canSaveToPhotos && item?.kind === 'video')}
              <ActionMenu label={i18n.t('timeline.moreActions')}>
                {#snippet trigger({ props })}
                  <IconButton
                    {...props}
                    label={i18n.t('timeline.moreActions')}
                    size="medium"
                    variant="ghost"
                  >
                    <DotsThreeIcon />
                  </IconButton>
                {/snippet}
                {#if canSaveToPhotos && (isImage || item?.kind === 'video')}
                  <ActionMenuItem onSelect={() => void mediaActions.download()}>
                    <FileArrowDownIcon />
                    {i18n.t('viewer.saveToFiles')}
                  </ActionMenuItem>
                  <ActionMenuItem onSelect={() => void mediaActions.saveToPhotos()}>
                    <ImagesIcon />
                    {i18n.t('viewer.saveToPhotos')}
                  </ActionMenuItem>
                  <ActionMenuSeparator />
                {/if}
                {#if isImage}
                  <ActionMenuItem onSelect={() => void mediaActions.copyImage()}>
                    <CopyIcon />
                    {i18n.t('viewer.copyImage')}
                  </ActionMenuItem>
                  <ActionMenuItem onSelect={() => rotateBy(90)}>
                    <ArrowClockwiseIcon />
                    {i18n.t('viewer.rotate')}
                  </ActionMenuItem>
                  <ActionMenuItem
                    kind="checkbox"
                    checked={view.pixelated}
                    onSelect={() => (view.pixelated = !view.pixelated)}
                  >
                    <SquaresFourIcon />
                    {i18n.t('viewer.pixelate')}
                  </ActionMenuItem>
                  <ActionMenuItem
                    onSelect={() => spoilerVisibility.set(spoilerKey, !spoilerHidden)}
                  >
                    {#if spoilerHidden}<EyeIcon />{:else}<EyeSlashIcon />{/if}
                    {i18n.t(
                      spoilerHidden ? 'timeline.revealImageUnnamed' : 'timeline.hideImageUnnamed'
                    )}
                  </ActionMenuItem>
                {/if}
                {#if isImage || isPdf}
                  <ActionMenuItem
                    onSelect={() => {
                      view.rotation = 0;
                      view.pan = { x: 0, y: 0 };
                      view.fitsWindow = true;
                      if (isImage) fitToStage();
                      else view.zoom = 1;
                    }}
                  >
                    <ArrowCounterClockwiseIcon />
                    {i18n.t('viewer.reset')}
                  </ActionMenuItem>
                {/if}
                {#if onJump}
                  {#if isImage || isPdf}<ActionMenuSeparator />{/if}
                  <ActionMenuItem
                    onSelect={() => {
                      if (item) onJump(item.eventId);
                    }}
                  >
                    <ChatCenteredTextIcon />
                    {i18n.t('common.jumpToMessage')}
                  </ActionMenuItem>
                {/if}
              </ActionMenu>
            {/if}
            <IconButton
              class="close-button"
              label={i18n.t('common.close')}
              size="medium"
              variant="ghost"
              onclick={onClose}
            >
              <XIcon />
            </IconButton>
          </div>
        </header>

        <main
          class={[
            'stage',
            {
              spoilered: spoilerHidden,
              'has-nav': items.length > 1,
              'chrome-hidden': chromeHidden,
              magnifying: lens !== null,
            },
          ]}
          bind:this={stageEl}
          {@attach refitOnResize}
          onwheel={handleWheel}
          onpointerdown={startPan}
          ondblclick={toggleFileZoom}
          onpointermove={movePan}
          onpointerup={endPan}
          onpointercancel={endPan}
        >
          {#if index > 0}
            <MediaViewerNavButton direction="previous" onclick={previous} />
          {/if}
          {#if spoilerHidden && !isImage}
            <Button class="spoiler-reveal" onclick={() => spoilerVisibility.set(spoilerKey, false)}>
              {spoiler ? `${spoiler} — ` : ''}{i18n.t('timeline.spoilerMedia')}
            </Button>
          {:else if url}
            {#if item.kind === 'video' || item.kind === 'audio'}
              <MediaViewerPlayer
                kind={item.kind}
                {url}
                label={mediaLabel}
                {fileName}
                playback={item.kind === 'video' ? item.playback : null}
              />
            {:else if item.kind === 'file'}
              <PdfViewer
                src={url}
                name={fileName}
                page={view.pdfPage}
                zoom={view.zoom}
                anchor={pdfAnchor}
                onPages={(pages) => {
                  view.pdfPages = pages;
                }}
              />
            {:else}
              <img
                bind:this={imageEl}
                class={{ pixelated: view.pixelated, dragging, instant, spoilered: spoilerHidden }}
                src={url}
                alt={spoilerHidden ? '' : description || mediaLabel || i18n.t('viewer.imageAlt')}
                aria-hidden={spoilerHidden ? 'true' : undefined}
                draggable="false"
                style:opacity={view.imageReady ? undefined : 0}
                style:transform={`translate(${String(view.pan.x + swipeX)}px, ${String(view.pan.y + swipeY)}px) scale(${String(view.zoom)}) rotate(${String(view.rotation)}deg)`}
                {@attach mediaEvents({ load: onImageLoad })}
                oncontextmenu={mouseContextMenu(openImageMenu)}
              />
              {#if lens}
                <div
                  class="lens"
                  aria-hidden="true"
                  style:left={`${String(lens.x - lens.stage.x - lensSettings.size / 2)}px`}
                  style:top={`${String(lens.y - lens.stage.y - lensSettings.size / 2)}px`}
                  style:width={`${String(lensSettings.size)}px`}
                  style:height={`${String(lensSettings.size)}px`}
                >
                  <img
                    class={{ pixelated: view.pixelated }}
                    src={url}
                    alt=""
                    draggable="false"
                    style:width={`${String(lens.image.width * lensSettings.zoom)}px`}
                    style:height={`${String(lens.image.height * lensSettings.zoom)}px`}
                    style:transform={`translate(${String(lensSettings.size / 2 - (lens.x - lens.image.x) * lensSettings.zoom)}px, ${String(lensSettings.size / 2 - (lens.y - lens.image.y) * lensSettings.zoom)}px)`}
                  />
                </div>
              {/if}
              <ActionMenu
                bind:open={imageMenuOpen}
                label={i18n.t('viewer.imageMenu')}
                anchor={imageMenuAnchor}
                side="bottom"
                align="start"
              >
                <ActionMenuItem onSelect={() => void mediaActions.copyImage()}>
                  <CopyIcon />
                  {i18n.t('viewer.copyImage')}
                </ActionMenuItem>
                <ActionMenuItem onSelect={() => void mediaActions.save()}>
                  <DownloadSimpleIcon />
                  {downloadLabel}
                </ActionMenuItem>
              </ActionMenu>
            {/if}
          {:else if failed}
            <div class="error">
              <strong>{i18n.t('timeline.mediaUnavailable')}</strong>
              <span>{i18n.t('timeline.mediaUnavailableDetail')}</span>
            </div>
          {:else}
            <MediaViewerPending {preview} percent={loading.percent} />
          {/if}
          {#if isImage && spoilerHidden}
            <ImageSpoilerControl
              hidden
              reason={spoiler}
              name={fileName}
              ontoggle={() => spoilerVisibility.set(spoilerKey, false)}
            />
          {/if}
          {#if index < items.length - 1}
            <MediaViewerNavButton direction="next" onclick={next} />
          {/if}
        </main>

        {#if description}
          <footer class={['bottom-bar', { 'chrome-hidden': chromeHidden }]}>
            <p class="description" dir="auto">{description}</p>
          </footer>
        {/if}
        {#if isPdf && view.pdfPages > 1}
          <footer class={['bottom-bar', { 'chrome-hidden': chromeHidden }]}>
            <div class="zoom-controls">
              <IconButton
                label={i18n.t('pdf.previousPage')}
                size="small"
                variant="ghost"
                disabled={view.pdfPage <= 1}
                onclick={() => (view.pdfPage -= 1)}
              >
                <CaretLeftIcon />
              </IconButton>
              <span>
                {i18n.t('pdf.pageIndicator', { page: view.pdfPage, pages: view.pdfPages })}
              </span>
              <IconButton
                label={i18n.t('pdf.nextPage')}
                size="small"
                variant="ghost"
                disabled={view.pdfPage >= view.pdfPages}
                onclick={() => (view.pdfPage += 1)}
              >
                <CaretRightIcon />
              </IconButton>
            </div>
          </footer>
        {/if}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
{/if}

<style>
  .heading {
    display: grid;
    flex: 1;
    gap: var(--space-050);
    min-width: 0;
  }

  .heading strong,
  .heading span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .heading span {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
  }

  .error {
    color: var(--crit-main);
    display: grid;
    gap: var(--space-200);
    text-align: center;
  }

  .error span {
    color: var(--surface-var-on-container);
  }

  .description {
    margin: 0;
    max-height: 30dvh;
    max-width: 60ch;
    overflow: auto;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }

  .zoom-level {
    background: none;
    border: 0;
    color: inherit;
    cursor: text;
    font: inherit;
    min-width: 4em;
    padding: 0;
    text-align: center;
  }

  .zoom-level input {
    all: unset;
    field-sizing: content;
    text-align: center;
  }

  @media (--app-layout) {
    .error,
    .error span {
      color: var(--media-on-scrim);
    }
  }

  :global(.viewer) {
    background: var(--surface-var-container);
    color: var(--surface-var-on-container);
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    height: 100dvh;
    inset: 0;
    overscroll-behavior: contain;
    position: fixed;
    width: 100vw;
  }

  :global(.viewer.immersive) {
    background: var(--viewer-immersive);
  }

  .toolbar,
  .bottom-bar {
    --ghost-hover: var(--surface-var-container-hover);
    --ghost-active: var(--surface-var-container-active);

    align-items: center;
    background: var(--surface-var-container);
    display: flex;
    justify-content: space-between;
    min-width: 0;
    padding: calc(var(--space-200) + var(--safe-area-inset-top))
      max(var(--space-300), var(--safe-right)) var(--space-200)
      max(var(--space-300), var(--safe-left));
    position: relative;
    z-index: 1;
  }

  .bottom-bar {
    border-top: var(--border-width) solid var(--surface-container-line);
    justify-content: center;
    padding: var(--space-200) max(var(--space-300), var(--safe-right))
      calc(var(--space-200) + var(--safe-bottom)) max(var(--space-300), var(--safe-left));
  }

  .actions,
  .zoom-controls {
    align-items: center;
    display: flex;
    gap: var(--space-150);
    min-width: 0;
  }

  .actions {
    flex: none;
    gap: var(--space-100);
  }

  .actions :global(.close-button) {
    margin-inline-start: var(--space-200);
  }

  .zoom-controls {
    display: none;
  }

  .actions .zoom-controls {
    margin-inline-end: var(--space-200);
  }

  .stage {
    --stage-padding-block: var(--space-200);
    --stage-padding-left: var(--space-200);
    --stage-padding-right: var(--space-200);

    align-items: center;
    display: flex;
    justify-content: center;
    min-height: 0;
    overflow: hidden;
    padding: var(--stage-padding-block) var(--stage-padding-right) var(--stage-padding-block)
      var(--stage-padding-left);
    position: relative;
    touch-action: none;
  }

  .stage.has-nav {
    --stage-padding-left: calc(
      max(var(--space-100), var(--safe-left)) + var(--control-height-500) + var(--space-200)
    );
    --stage-padding-right: calc(
      max(var(--space-100), var(--safe-right)) + var(--control-height-500) + var(--space-200)
    );
  }

  .stage :global(.pdf-viewer) {
    height: 100%;
    width: 100%;
  }

  .stage img {
    cursor: grab;
    display: block;
    height: auto;
    max-height: none;
    max-width: none;
    user-select: none;
    width: auto;
    will-change: transform;
  }

  .stage img.dragging {
    cursor: grabbing;
  }

  .stage img.spoilered,
  .stage.spoilered :global(.viewer-preview) {
    filter: blur(2.75rem);
    pointer-events: none;
  }

  @media (prefers-reduced-motion: no-preference) {
    .stage img {
      transition: transform var(--motion-normal) var(--ease-smooth-out);
    }

    .stage img.dragging,
    .stage img.instant {
      transition: none;
    }
  }

  .stage img.pixelated {
    image-rendering: pixelated;
  }

  .stage.magnifying,
  .stage.magnifying img {
    cursor: none;
  }

  .lens {
    background: var(--viewer-immersive);
    border-radius: 50%;
    box-shadow: var(--shadow-float);
    overflow: hidden;
    pointer-events: none;
    position: absolute;
    z-index: 1;
  }

  .stage .lens img {
    left: 0;
    position: absolute;
    top: 0;
    transition: none;
  }

  .toolbar.chrome-hidden,
  .bottom-bar.chrome-hidden,
  .stage.chrome-hidden :global(.viewer-nav) {
    opacity: 0;
    visibility: hidden;
  }

  @media (prefers-reduced-motion: no-preference) {
    :global(.viewer) {
      transition: background-color var(--motion-normal) var(--ease-smooth-out);
    }

    .toolbar,
    .bottom-bar {
      transition:
        opacity var(--motion-normal) var(--ease-smooth-out),
        visibility var(--motion-normal);
    }
  }

  @media (--compact-layout) {
    .stage.has-nav {
      --stage-padding-left: var(--space-200);
      --stage-padding-right: var(--space-200);
    }

    :global(.viewer) {
      grid-template-rows: minmax(0, 1fr);
    }

    .toolbar,
    .bottom-bar {
      background: color-mix(in srgb, var(--surface-var-container) 85%, transparent);
      inset-inline: 0;
      position: absolute;
    }

    .toolbar {
      inset-block-start: 0;
    }

    .bottom-bar {
      border-top: 0;
      inset-block-end: 0;
    }
  }

  .stage :global(.viewer-preview) {
    aspect-ratio: auto;
    inset: var(--stage-padding-block) var(--stage-padding-right) var(--stage-padding-block)
      var(--stage-padding-left);
    margin: auto;
    max-height: var(--preview-height, none);
    max-width: var(--preview-width, none);
    position: absolute;
  }

  .stage :global(.viewer-preview :is(.media-image-content, .media-image-blurhash)) {
    object-fit: contain;
  }

  .stage
    :global(
      .viewer-preview
        :is(
          .media-image-placeholder,
          .media-image-progress,
          .media-image-size,
          .media-image-unavailable
        )
    ) {
    display: none;
  }

  @media (--app-layout) {
    :global(.viewer) {
      background: color-mix(in srgb, var(--viewer-immersive) 90%, transparent);
    }

    .toolbar {
      padding: calc(var(--space-300) + var(--safe-area-inset-top))
        max(var(--space-400), var(--safe-right)) var(--space-300)
        max(var(--space-400), var(--safe-left));
    }

    .bottom-bar {
      padding: var(--space-300) max(var(--space-400), var(--safe-right))
        calc(var(--space-300) + var(--safe-bottom)) max(var(--space-400), var(--safe-left));
    }

    .zoom-controls {
      display: flex;
    }

    .stage {
      --stage-padding-block: var(--space-400);
      --stage-padding-left: var(--space-400);
      --stage-padding-right: var(--space-400);
    }

    .stage.has-nav {
      --stage-padding-left: calc(var(--space-600) + var(--control-height-500) + var(--space-200));
      --stage-padding-right: calc(var(--space-600) + var(--control-height-500) + var(--space-200));
    }
  }

  @supports not (color: color-mix(in srgb, black, white)) {
    @media (--compact-layout) {
      .toolbar,
      .bottom-bar {
        background: var(--surface-container);
      }
    }

    @media (--app-layout) {
      :global(.viewer) {
        background: var(--viewer-immersive);
      }
    }
  }
</style>
