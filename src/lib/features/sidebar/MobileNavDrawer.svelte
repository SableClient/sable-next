<script lang="ts">
  import { clamp } from '#lib/clamp.js';
  import { untrack, type Snippet } from 'svelte';
  import { on } from 'svelte/events';
  import { page } from '$app/state';
  import { i18n } from '#lib/i18n.js';
  import { isPlainClick } from '#lib/ui/plain-click.js';
  import { afterNextPaint } from '#lib/ui/after-paint.js';
  import BackIcon from 'phosphor-svelte/lib/CaretLeftIcon';
  import PanelHeader from '#lib/ui/primitives/PanelHeader.svelte';
  import PanelHeaderButton from '#lib/ui/primitives/PanelHeaderButton.svelte';
  import SidebarNav from '#lib/features/sidebar/SidebarNav.svelte';
  import UserQuickTools from '#lib/features/sidebar/UserQuickTools.svelte';
  import { providePageMeta } from '#lib/core/page-meta.js';
  import { HorizontalSwipe } from '#lib/ui/horizontal-swipe.svelte.js';
  import { inlineSign } from '#lib/language.svelte.js';
  import { AppLayout } from '#lib/ui/app-layout.svelte.js';
  import {
    backToRoomList,
    goToPage,
    MOBILE_TAB_PATHS,
    setMobileDrawerOpen,
  } from '#lib/features/room/room-navigation.js';
  import CoreHealthBanner from '#lib/ui/CoreHealthBanner.svelte';
  import BottomSheet from '#lib/ui/primitives/BottomSheet.svelte';
  import AlertList, { alertListState } from './AlertList.svelte';

  interface Props {
    children: Snippet;
  }

  let { children }: Props = $props();

  let position = $state<number | undefined>();
  const swipe = new HorizontalSwipe();
  let sign = $derived(inlineSign());
  let swipeWidth = 0;
  let cancelSettle: (() => void) | undefined;
  let cancelRoute: (() => void) | undefined;
  let track: HTMLDivElement | undefined;
  let inertOpen = $state<boolean | undefined>();
  let inertTimer: ReturnType<typeof setTimeout> | undefined;
  let focusContentOnSettle = false;
  const appLayout = new AppLayout();
  /** Routes whose own index is the room list. Anywhere else the list would
      hide the page that was asked for behind an inert panel. Keyed on the path
      so room-list hydration cannot flash the sidebar over a room. */
  const LIST_INDEX_PATHS = new Set(['/home', '/rooms', '/direct']);
  const BLANK_INDEX_PATHS = new Set(['/home', '/rooms']);
  let pathname = $derived(page.url.pathname);
  let settledPath = $state(page.url.pathname);
  let routeChanging = $derived(
    pathname !== settledPath &&
      (page.params.roomId === undefined || MOBILE_TAB_PATHS.has(settledPath))
  );
  let spaceIndex = $derived(/^\/space\/[^/]+$/.test(pathname));
  let spaceLobbyOrRules = $derived(/^\/space\/[^/]+\/(?:lobby|rules)$/.test(pathname));
  let settingsPage = $derived(/^\/settings(\/[^/]+)?$/.test(pathname));
  let defaultOpen = $derived(LIST_INDEX_PATHS.has(pathname) || spaceIndex);
  let pinnedOpen = $derived(BLANK_INDEX_PATHS.has(pathname) || spaceIndex);
  let pinnedClosed = $derived(MOBILE_TAB_PATHS.has(pathname));
  let showMobileQuickTools = $derived(MOBILE_TAB_PATHS.has(pathname));
  let showMobileBackBar = $derived(
    !appLayout.current &&
      !pinnedOpen &&
      !showMobileQuickTools &&
      !spaceLobbyOrRules &&
      !settingsPage &&
      page.params.roomId === undefined
  );
  let open = $derived(
    pinnedClosed
      ? false
      : pinnedOpen ||
          (page.state.mobileDrawer === undefined ? defaultOpen : page.state.mobileDrawer === 'open')
  );
  let panelsOpen = $derived(inertOpen ?? open);

  function settleInert() {
    clearTimeout(inertTimer);
    inertTimer = undefined;
    inertOpen = open;
    if (!focusContentOnSettle || open) return;
    focusContentOnSettle = false;
    requestAnimationFrame(() => {
      document.getElementById('main-content')?.focus();
    });
  }

  $effect(() => {
    const next = open;
    const current = untrack(() => inertOpen);
    if (current === next) return;
    const duration =
      current === undefined || !track
        ? 0
        : parseFloat(getComputedStyle(track).transitionDuration) * 1000;
    if (!duration) {
      settleInert();
      return;
    }
    inertTimer = setTimeout(settleInert, duration + 100);
    return () => {
      clearTimeout(inertTimer);
    };
  });

  const pageMeta = $state({
    title: '',
  });
  providePageMeta(pageMeta);
  let pageTitle = $derived(pageMeta.title);

  // Navigating out from under a drag would otherwise leave the track pinned at
  // the gesture's last offset.
  $effect(() => {
    const next = pathname;
    cancelSettling();
    cancelRoute?.();
    cancelRoute = afterNextPaint(() => {
      settledPath = next;
      cancelRoute = undefined;
    });
    position = undefined;
    swipe.cancel();
    return () => {
      cancelRoute?.();
    };
  });

  function cancelSettling() {
    cancelSettle?.();
    cancelSettle = undefined;
  }

  function settleDrawer() {
    // Give the browser a rendered frame with transitions enabled before
    // releasing the drag offset to the open or closed transform.
    cancelSettle = afterNextPaint(() => {
      position = undefined;
      cancelSettle = undefined;
    });
  }

  function setOpen(next: boolean): void {
    if (next === open || (!next && pinnedOpen)) return;
    setMobileDrawerOpen(next);
    if (!next) {
      focusContentOnSettle = true;
      return;
    }
    requestAnimationFrame(() => {
      document.getElementById('drawer-toggle')?.focus();
    });
  }

  function handleTouchStart(event: TouchEvent) {
    cancelSettling();
    if (appLayout.current) return;
    const target = event.currentTarget;
    if (!(target instanceof HTMLDivElement)) return;

    const width = target.clientWidth;
    if (width === 0 || pinnedClosed) return;

    if (swipe.start(event, open ? 0 : -width * sign)) swipeWidth = width;
  }

  function handleTouchMove(event: TouchEvent) {
    const next = swipe.move(event, (x) => sign * clamp(sign * x, -swipeWidth, 0));
    if (next === undefined) return;
    position = next;
    if (event.cancelable) event.preventDefault();
  }

  function finishGesture(cancelled: boolean) {
    const currentPosition = swipe.position;
    const result = swipe.finish(cancelled);
    if (!result) {
      position = undefined;
      return;
    }

    if (result.handled) {
      if (result.direction === 'right') {
        setOpen(sign > 0);
      } else if (result.direction === 'left') {
        setOpen(sign < 0);
      } else {
        setOpen(sign * currentPosition > -swipeWidth / 2);
      }
    }

    settleDrawer();
  }

  function revealCurrentPage(event: MouseEvent) {
    if (event.defaultPrevented || appLayout.current || !(event.target instanceof Element)) return;
    const link = event.target.closest('a[href]');
    if (!(link instanceof HTMLAnchorElement)) return;
    if (
      !isPlainClick(event) ||
      link.origin !== page.url.origin ||
      link.target ||
      link.hasAttribute('download')
    ) {
      return;
    }
    if (
      link.pathname === pathname &&
      new URL(link.href).searchParams.get('thread') === page.url.searchParams.get('thread')
    ) {
      event.preventDefault();
      setOpen(false);
      return;
    }
    event.preventDefault();
    goToPage(link.href);
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      setOpen((event.key === 'ArrowRight') === sign > 0);
    }
  }
</script>

<div
  class="drawer-viewport"
  role="group"
  aria-label={i18n.t('nav.primary')}
  ontouchstart={handleTouchStart}
  {@attach (node) => on(node, 'touchmove', handleTouchMove, { passive: false })}
  ontouchend={() => {
    finishGesture(false);
  }}
  ontouchcancel={() => {
    finishGesture(true);
  }}
>
  <button
    id="drawer-toggle"
    class="screen-reader-only"
    type="button"
    aria-label={open ? i18n.t('nav.showConversation') : i18n.t('nav.showRoomList')}
    aria-pressed={open}
    aria-describedby="drawer-instructions"
    onclick={() => {
      setOpen(!open);
    }}
    onkeydown={handleKeydown}
  ></button>
  <p id="drawer-instructions" class="screen-reader-only">
    {i18n.t('nav.mobilePanelInstructions')}
  </p>
  <div
    bind:this={track}
    class={['drawer-track', { open, dragging: swipe.dragging, 'route-changing': routeChanging }]}
    style:transform={position === undefined
      ? undefined
      : `translate3d(${String(position)}px, 0, 0)`}
    ontransitionend={(event) => {
      if (event.target !== event.currentTarget || event.propertyName !== 'transform') return;
      if (inertTimer !== undefined) settleInert();
    }}
  >
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <section
      class="drawer-panel navigation-panel"
      inert={!panelsOpen || appLayout.current}
      onclick={revealCurrentPage}
    >
      {#if !appLayout.current}
        <SidebarNav mobile />
      {/if}
    </section>
    <section
      class={[
        'drawer-panel content-panel',
        { 'with-quick-tools': showMobileQuickTools, 'with-back-bar': showMobileBackBar },
      ]}
      inert={panelsOpen && !appLayout.current}
    >
      <CoreHealthBanner />
      {#if showMobileBackBar}
        <PanelHeader class="mobile-back-bar" title={pageTitle}>
          {#snippet prefix()}
            <PanelHeaderButton
              class="back-button"
              label={i18n.t('timeline.back')}
              onclick={backToRoomList}
            >
              <BackIcon class="mirror-rtl" />
            </PanelHeaderButton>
          {/snippet}
        </PanelHeader>
      {/if}
      <div id="main-content" class="content" tabindex="-1">
        {@render children()}
      </div>
      {#if !appLayout.current}
        <BottomSheet
          bind:open={alertListState.open}
          contentInset={false}
          background="transparent"
          label=""
          closeLabel=""
        >
          <AlertList />
        </BottomSheet>
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <div class="mobile-quick-tools" onclick={revealCurrentPage}><UserQuickTools mobile /></div>
      {/if}
    </section>
  </div>
</div>

<style>
  .drawer-viewport {
    height: 100%;
    overflow: clip;
    touch-action: pan-y;
  }

  .drawer-track {
    display: flex;
    height: 100%;
    transform: translateX(calc(-50% * var(--inline-sign)));
    width: 200%;
    will-change: transform;
  }

  .drawer-track.open {
    transform: translateX(0);
  }

  .drawer-panel {
    --edge-inset-top: var(--safe-top);
    --edge-inset-bottom: max(0px, calc(var(--safe-bottom) - var(--keyboard-overlap)));

    display: flex;
    flex: 0 0 50%;
    height: 100%;
    min-width: 0;
    overflow: hidden;
    padding: var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left);
    width: 50%;
  }

  .navigation-panel {
    background: var(--bg-container);
    color: var(--bg-on-container);
  }

  .content-panel {
    background: var(--surface-container);
    color: var(--surface-on-container);
    flex-direction: column;
  }

  .content {
    display: flex;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }

  @media (prefers-reduced-motion: no-preference) {
    .drawer-track:not(.open) .content {
      view-transition-name: tab-page;
    }

    .drawer-track.open .navigation-panel :global(.mobile-tools),
    .drawer-track:not(.open) .content-panel.with-quick-tools :global(.mobile-tools) {
      view-transition-name: tab-bar;
    }
  }

  .mobile-quick-tools {
    flex: 0 0 auto;
    height: 0;
    visibility: collapse;
  }

  .content-panel.with-quick-tools .mobile-quick-tools {
    height: auto;
    visibility: visible;
  }

  .content-panel:not(.with-quick-tools) :global(.app-page-shell .app-page-header h1) {
    height: 0;
    visibility: collapse;
  }

  @media (--compact-layout) {
    .content-panel:has(> :global([role='alert'])) {
      --edge-inset-top: 0px;
    }

    .content-panel > :global([role='alert']) {
      padding-block-start: calc(var(--safe-top) + var(--space-300));
    }

    .content-panel.with-back-bar,
    .content-panel:has(> :global([role='alert'])),
    .content-panel:has(> .content > :global([data-inset-owner~='top'])) {
      padding-top: 0;
    }

    .navigation-panel,
    .content-panel.with-quick-tools,
    .content-panel:has(> .content > :global([data-inset-owner~='bottom'])) {
      padding-bottom: calc(var(--safe-bottom) - var(--edge-inset-bottom));
    }
  }

  @media (prefers-reduced-motion: no-preference) {
    :global(html:not([data-reduced-motion='on'])) .drawer-track:not(.dragging, .route-changing) {
      transition: transform var(--duration-medium) var(--ease-slide);
    }
  }

  @media (--app-layout) {
    .mobile-quick-tools {
      display: none;
    }

    .content-panel {
      --edge-inset-inline-end: var(--top-bar-inline-end);

      padding-top: var(--top-bar-inset-top, var(--safe-top));
    }

    .drawer-viewport {
      margin-inline-start: calc(
        var(--navigation-rail-width) + var(--room-nav-width) + var(--safe-left)
      );
    }

    .screen-reader-only,
    .navigation-panel {
      display: none;
    }

    .drawer-track,
    .drawer-track.open {
      transform: none;
      width: 100%;
    }

    .drawer-panel,
    .content-panel {
      --edge-inset-top: 0px;
      --edge-inset-bottom: 0px;

      flex-basis: 100%;
      padding-inline-start: 0;
      width: 100%;
    }
  }
</style>
