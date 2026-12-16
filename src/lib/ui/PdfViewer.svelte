<script lang="ts">
  import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
  import pdfWorkerSrc from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

  import { untrack } from 'svelte';
  import { on } from 'svelte/events';
  import { devicePixelRatio } from 'svelte/reactivity/window';

  import { i18n } from '#lib/i18n.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import Spinner from '#lib/ui/primitives/Spinner.svelte';
  import WarningIcon from 'phosphor-svelte/lib/WarningIcon';

  interface Props {
    src: string;
    name: string;
    page?: number;
    zoom?: number;
    /** The viewport point a zoom keeps in place; the frame's centre without one. */
    anchor?: { x: number; y: number } | null;
    onPages?: (pages: number) => void;
  }

  let { src, name, page = 1, zoom = 1, anchor = null, onPages }: Props = $props();

  let frame = $state<HTMLElement>();
  let canvas = $state<HTMLCanvasElement>();
  let doc = $state<PDFDocumentProxy | null>(null);
  let numPages = $state(0);
  let contentRect = $state<DOMRectReadOnly>();
  let containerWidth = $derived(contentRect?.width ?? 0);
  let containerHeight = $derived(contentRect?.height ?? 0);
  let loading = $state(true);
  let failed = $state(false);
  let attempt = $state(0);

  let canvasLabel = $derived(i18n.t('pdf.documentLabel', { name, page, pages: numPages }));

  $effect(() => {
    void attempt;
    let active = true;
    loading = true;
    failed = false;
    doc = null;
    numPages = 0;

    const pdfjsLibPromise = import('pdfjs-dist/legacy/build/pdf.mjs');
    const loadingTask = pdfjsLibPromise.then((pdfjsLib) => {
      pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerSrc;
      return pdfjsLib.getDocument({ url: src });
    });

    void loadingTask
      .then((task) => task.promise)
      .then((loaded) => {
        if (!active) return;
        doc = loaded;
        numPages = loaded.numPages;
        onPages?.(loaded.numPages);
        loading = false;
      })
      .catch((error: unknown) => {
        if (!active) return;
        console.warn('[sable pdf] the document could not be loaded', error);
        failed = true;
        loading = false;
      });

    return () => {
      active = false;
      void loadingTask.then((task) => task.destroy());
    };
  });

  $effect(() => {
    const activeDoc = doc;
    const target = canvas;
    const width = containerWidth;
    const height = containerHeight;
    const magnification = zoom;
    const pageIndex = page;
    const outputScale = devicePixelRatio.current || 1;
    if (!activeDoc || !target || width <= 0) return;
    const keep = untrack(() => keptPoint(target));

    let cancelled = false;
    let renderTask: RenderTask | null = null;

    void (async () => {
      const pdfPage = await activeDoc.getPage(pageIndex);
      if (cancelled) return;
      const unscaled = pdfPage.getViewport({ scale: 1 });
      const fit =
        height > 0
          ? Math.min(width / unscaled.width, height / unscaled.height)
          : width / unscaled.width;
      const viewport = pdfPage.getViewport({ scale: fit * magnification });
      const context = target.getContext('2d');
      if (!context) return;

      target.width = Math.floor(viewport.width * outputScale);
      target.height = Math.floor(viewport.height * outputScale);
      target.style.width = `${String(viewport.width)}px`;
      target.style.height = `${String(viewport.height)}px`;
      if (keep && frame) {
        const resized = target.getBoundingClientRect();
        frame.scrollLeft += resized.left + keep.x * resized.width - keep.at.x;
        frame.scrollTop += resized.top + keep.y * resized.height - keep.at.y;
      }
      const transform = outputScale === 1 ? undefined : [outputScale, 0, 0, outputScale, 0, 0];

      renderTask = pdfPage.render({ canvas: target, canvasContext: context, viewport, transform });
      try {
        await renderTask.promise;
      } catch (error) {
        if (!cancelled) console.debug('[sable pdf] page render did not complete', error);
      }
    })();

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  });

  function keptPoint(target: HTMLCanvasElement) {
    const rect = target.getBoundingClientRect();
    if (!frame || rect.width === 0 || rect.height === 0) return null;
    const bounds = frame.getBoundingClientRect();
    const at = anchor ?? {
      x: bounds.left + bounds.width / 2,
      y: bounds.top + bounds.height / 2,
    };
    return { at, x: (at.x - rect.left) / rect.width, y: (at.y - rect.top) / rect.height };
  }

  const DRAG_SLOP = 4;

  function dragToPan(node: HTMLElement) {
    let drag: { pointerId: number; x: number; y: number; moved: boolean } | null = null;
    const offDown = on(node, 'pointerdown', (event) => {
      if (event.pointerType !== 'mouse' || event.button !== 0) return;
      drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    });
    const offMove = on(node, 'pointermove', (event) => {
      if (drag?.pointerId !== event.pointerId) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < DRAG_SLOP) return;
      if (!drag.moved) node.setPointerCapture(event.pointerId);
      drag.moved = true;
      node.scrollLeft -= dx;
      node.scrollTop -= dy;
      drag.x = event.clientX;
      drag.y = event.clientY;
    });
    const offUp = on(node, 'pointerup', (event) => {
      if (drag?.pointerId === event.pointerId && !drag.moved) drag = null;
    });
    const offCancel = on(node, 'pointercancel', () => {
      drag = null;
    });
    const offClick = on(
      node,
      'click',
      (event) => {
        if (!drag?.moved) return;
        drag = null;
        event.stopPropagation();
      },
      { capture: true }
    );
    return () => {
      offDown();
      offMove();
      offUp();
      offCancel();
      offClick();
    };
  }

  function retry(): void {
    attempt += 1;
  }
</script>

<div class="pdf-viewer" bind:contentRect>
  <div class="pdf-page-frame" bind:this={frame} {@attach dragToPan}>
    {#if loading}
      <Spinner label={i18n.t('a11y.loading')} />
    {:else if failed}
      <div class="pdf-error">
        <WarningIcon />
        <p>{i18n.t('pdf.loadFailed')}</p>
        <Button size="small" onclick={retry}>{i18n.t('common.retry')}</Button>
      </div>
    {:else}
      <div role="img" aria-label={canvasLabel}>
        <canvas bind:this={canvas} class="pdf-canvas"></canvas>
      </div>
    {/if}
  </div>
</div>

<style>
  .pdf-viewer {
    display: flex;
    flex-direction: column;
    gap: var(--space-100);
    height: 100%;
    min-height: 0;
    width: 100%;
  }

  .pdf-page-frame {
    background: var(--surface-container);
    border-radius: var(--radius);
    display: flex;
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    width: 100%;
  }

  .pdf-page-frame > :global(*) {
    margin: auto;
  }

  .pdf-canvas {
    display: block;
  }

  .pdf-error {
    align-items: center;
    color: var(--surface-on-container);
    display: flex;
    flex-direction: column;
    gap: var(--space-100);
    padding: var(--space-200);
    text-align: center;
  }
</style>
