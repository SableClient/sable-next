<script lang="ts">
  import { Dialog } from 'bits-ui';
  import type { Snippet } from 'svelte';

  import { holdOverlayBack } from '#lib/platform/overlay-back.svelte.js';
  import { suppressBanners } from '#lib/ui/banner-suppression.svelte.js';
  import { overlayLayer } from '#lib/ui/overlay-layer.js';
  import { leaveUnlessUnsaved } from '#lib/ui/unsaved-guard.js';

  type DialogVariant = 'drawer' | 'settings' | 'verification' | 'sheet' | 'fullscreen';

  interface Props {
    open?: boolean;
    variant: DialogVariant;
    ownsBack?: boolean;
    label?: string;
    contentStyle?: string;
    contentClass?: string;
    onOpenChange?: (open: boolean) => void;
    onOpenAutoFocus?: (event: Event) => void;
    onConfirm?: () => void;
    children: Snippet;
  }

  let {
    open = $bindable(),
    variant,
    ownsBack = false,
    label,
    contentStyle,
    contentClass = '',
    onOpenChange,
    onOpenAutoFocus,
    onConfirm,
    children,
  }: Props = $props();

  function setOpen(next: boolean | undefined): void {
    if (next !== false) {
      open = next;
      onOpenChange?.(true);
      return;
    }
    leaveUnlessUnsaved(() => {
      open = false;
      onOpenChange?.(false);
    });
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    onConfirm?.();
  }

  function keepOpenOnProtectedInteraction(event: PointerEvent): void {
    if (
      event.target instanceof Element &&
      event.target.closest('.titlebar, .dialog-content[data-state="open"]')
    )
      event.preventDefault();
  }

  $effect(() => {
    if (open === true) return suppressBanners();
  });

  holdOverlayBack(
    () => open === true && !ownsBack,
    () => {
      open = false;
      onOpenChange?.(false);
    }
  );
</script>

<Dialog.Root bind:open={() => open, setOpen}>
  <Dialog.Portal>
    <Dialog.Overlay
      class={['dialog-backdrop', `dialog-backdrop-${variant}`]}
      data-sable="dialog-backdrop"
      {...overlayLayer()}
    />
    <Dialog.Content
      class={['dialog-content', `dialog-content-${variant}`, contentClass]}
      data-sable="dialog"
      {...overlayLayer()}
      style={contentStyle}
      aria-label={label}
      {onOpenAutoFocus}
      onInteractOutside={keepOpenOnProtectedInteraction}
    >
      {#if onConfirm}
        <form class="dialog-form" onsubmit={submit}>{@render children()}</form>
      {:else}
        {@render children()}
      {/if}
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<style>
  .dialog-form {
    display: contents;
  }

  :global(.dialog-backdrop) {
    background: var(--overlay);
    inset: 0;
    position: fixed;
  }

  :global(.dialog-backdrop[data-state='closed']),
  :global(.dialog-content[data-state='closed']) {
    /* stylelint-disable-next-line declaration-no-important -- bits-ui sets inline pointer-events: auto */
    pointer-events: none !important;
  }

  :global(.dialog-content) {
    box-sizing: border-box;
    position: fixed;
  }

  :global(.dialog-backdrop-drawer) {
    background: none;
    border: 0;
  }

  :global(.dialog-content-drawer) {
    border: 0;
    inset-block: var(--safe-top) var(--safe-bottom);
    inset-inline: auto var(--safe-inline-end);

    /* max-width: min(22rem, 85%); */
    padding: 0;
    width: 100%;
  }

  :global(.dialog-content-fullscreen) {
    background: var(--bg-container);
    border: 0;
    border-radius: 0;
    color: var(--bg-on-container);
    inset: 0;
    overflow: hidden;
    padding: var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left);
  }

  :global(.dialog-content-settings) {
    background: var(--bg-container);
    border: 0;
    border-radius: 0;
    box-shadow: var(--shadow-dialog);
    color: var(--bg-on-container);
    height: 100dvh;
    inset-inline-start: 0;
    max-width: 68rem;
    overflow: hidden;
    padding: var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left);
    top: 0;
    width: 100%;
  }

  :global(.dialog-content-verification),
  :global(.dialog-content-sheet) {
    --ghost-hover: var(--surface-container-hover);
    --ghost-active: var(--surface-container-active);
    --sheet-inset-bottom: max(0px, calc(var(--safe-bottom) - var(--keyboard-overlap)));

    background: var(--surface-container);
    border: var(--border-width) solid var(--surface-container-line);
    border-radius: var(--radius) var(--radius) 0 0;
    bottom: var(--keyboard-overlap);
    box-shadow: var(--shadow-dialog);
    color: var(--surface-on-container);

    /* Lets a body with `min-height: 0` shrink to the panel. */
    display: flex;
    flex-direction: column;
    max-height: calc(100dvh - var(--safe-top) - var(--safe-bottom) - var(--space-300) * 2);
    overflow: auto;
    padding: var(--space-400) calc(var(--space-400) + var(--safe-right)) var(--space-400)
      calc(var(--space-400) + var(--safe-left));

    /* Bottom-anchored, so the home indicator would otherwise sit on the content. */
    padding-bottom: calc(var(--space-400) + var(--sheet-inset-bottom));
    width: 100%;
  }

  /* Several dialog bodies cap themselves against the viewport. Keep those
     widths inside this panel's padded content box on narrow screens. */
  :global(.dialog-content-verification > *) {
    max-width: 100%;
  }

  /* BottomSheet scrolls its own body and clears the home indicator there. */
  :global(.dialog-content-sheet) {
    max-height: calc(100dvh - var(--safe-top) - var(--keyboard-overlap) - var(--space-300) * 2);
    overflow: hidden;
    padding: 0 var(--safe-right) 0 var(--safe-left);
  }

  @media (width >= 42rem) {
    :global(.dialog-content-verification) {
      border-radius: var(--radius);
      bottom: auto;
      /* stylelint-disable-next-line csstools/use-logical -- centred, so the same in both directions */
      left: calc(50% + (var(--safe-left) - var(--safe-right)) / 2);
      max-width: min(
        var(--dialog-max-width, 34rem),
        calc(100vw - 3rem - var(--safe-left) - var(--safe-right))
      );
      padding: var(--space-500);
      top: calc(50% + (var(--safe-top) - var(--safe-bottom)) / 2);
      transform: translate(-50%, -50%);

      /* The mobile rule sets `width: 100%`, which held the panel at its max
         and left narrower content stranded against one edge. */
      width: fit-content;
    }
  }

  @media (--app-layout) {
    :global(.dialog-content-settings) {
      border: var(--border-width) solid var(--surface-container-line);
      border-radius: var(--radius);
      height: min(52rem, calc(100dvh - 3rem - var(--safe-top) - var(--safe-bottom)));
      inset-inline-start: auto;
      /* stylelint-disable-next-line csstools/use-logical -- centred, so the same in both directions */
      left: calc(50% + (var(--safe-left) - var(--safe-right)) / 2);
      padding: 0;
      top: calc(50% + (var(--safe-top) - var(--safe-bottom)) / 2);
      transform: translate(-50%, -50%);
      width: calc(100% - 3rem - var(--safe-left) - var(--safe-right));
    }
  }

  @keyframes dialog-backdrop-in {
    from {
      opacity: 0;
    }
  }

  @keyframes dialog-backdrop-out {
    to {
      opacity: 0;
    }
  }

  @keyframes dialog-in {
    from {
      opacity: 0;
      transform: translate(-50%, calc(-50% + var(--space-200))) scale(var(--scale-enter));
    }
  }

  @keyframes dialog-out {
    to {
      opacity: 0;
      transform: translate(-50%, calc(-50% + var(--space-200))) scale(var(--scale-enter));
    }
  }

  @keyframes sheet-in {
    from {
      filter: blur(var(--blur-small));
      opacity: 0;
      transform: translateY(var(--space-300));
    }
  }

  @keyframes sheet-out {
    to {
      opacity: 0;
      transform: translateY(var(--space-300));
    }
  }

  @keyframes drawer-in {
    from {
      opacity: 0;
      transform: translateX(calc(var(--space-400) * var(--inline-sign)));
    }
  }

  @keyframes drawer-out {
    to {
      opacity: 0;
      transform: translateX(calc(var(--space-400) * var(--inline-sign)));
    }
  }

  @media (prefers-reduced-motion: no-preference) {
    :global(html:not([data-reduced-motion='on']) .dialog-backdrop[data-state='open']) {
      animation: dialog-backdrop-in var(--duration-fast) var(--ease-smooth-out);
    }

    :global(html:not([data-reduced-motion='on']) .dialog-backdrop[data-state='closed']) {
      animation: dialog-backdrop-out var(--motion-normal) var(--ease-smooth-out) forwards;
    }

    :global(html:not([data-reduced-motion='on']) .dialog-content-drawer[data-state='open']) {
      animation: drawer-in var(--duration-slow) var(--ease-smooth-out);
    }

    :global(html:not([data-reduced-motion='on']) .dialog-content-drawer[data-state='closed']) {
      animation: drawer-out var(--duration-medium) var(--ease-smooth-out) forwards;
    }

    :global(html:not([data-reduced-motion='on']) .dialog-content-settings[data-state='open']),
    :global(html:not([data-reduced-motion='on']) .dialog-content-verification[data-state='open']),
    :global(html:not([data-reduced-motion='on']) .dialog-content-sheet[data-state='open']) {
      animation: sheet-in var(--duration-slow) var(--ease-smooth-out);
    }

    :global(html:not([data-reduced-motion='on']) .dialog-content-settings[data-state='closed']),
    :global(html:not([data-reduced-motion='on']) .dialog-content-verification[data-state='closed']),
    :global(html:not([data-reduced-motion='on']) .dialog-content-sheet[data-state='closed']) {
      animation: sheet-out var(--duration-medium) var(--ease-smooth-out) forwards;
    }

    :global(html:not([data-reduced-motion='on']) .dialog-content-sheet.sheet-settling) {
      transition: transform var(--duration-slow) var(--ease-smooth-out);
    }

    :global(html:not([data-reduced-motion='on']) .dialog-content-sheet.sheet-dismissing) {
      animation: none;
      transition: transform var(--duration-fast) var(--ease-smooth-out);
    }

    :global(.dialog-content-sheet.sheet-dragging) {
      transition: none;
    }
  }

  @media (prefers-reduced-motion: no-preference) and (width >= 42rem) {
    :global(html:not([data-reduced-motion='on']) .dialog-content-verification[data-state='open']) {
      animation: dialog-in var(--duration-fast) var(--ease-smooth-out);
    }

    :global(
      html:not([data-reduced-motion='on']) .dialog-content-verification[data-state='closed']
    ) {
      animation: dialog-out var(--motion-normal) var(--ease-smooth-out) forwards;
    }
  }

  @media (prefers-reduced-motion: no-preference) and (--app-layout) {
    :global(html:not([data-reduced-motion='on']) .dialog-content-settings[data-state='open']) {
      animation: dialog-in var(--duration-fast) var(--ease-smooth-out);
    }

    :global(html:not([data-reduced-motion='on']) .dialog-content-settings[data-state='closed']) {
      animation: dialog-out var(--motion-normal) var(--ease-smooth-out) forwards;
    }
  }
</style>
