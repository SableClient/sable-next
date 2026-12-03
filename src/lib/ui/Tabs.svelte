<script lang="ts">
  import { Tabs } from 'bits-ui';
  import { HorizontalSwipe } from './horizontal-swipe.svelte';
  import { clamp } from '#lib/clamp.ts';
  import type { Attachment } from 'svelte/attachments';
  import type { Snippet } from 'svelte';
  import { scrollHintX } from './scroll-hint';

  // A fudge factor used to make swiping feel more reliable.
  // This controls the midpoint of the swipe "gravity well":
  // a swipe must go at least this far towards the other end
  // before letting go will snap to the next tab.
  // A value of 0.5 would mean you have to swipe the current tab
  // halfway across the screen to switch tabs when you let go.
  const SWIPE_DIRECTION_BIAS_FACTOR = 0.3;

  interface Tab {
    label: string;
    value: string;
    body: Snippet;
  }

  interface Props {
    tabs: (Tab | null)[];
    value: string;
  }

  // The current animation state of the tab container.
  type SwipeState =
    | {
        // The user is performing a swipe gesture.
        state: 'gesture';
        // The index of the tab that the swipe gesture started on.
        // This is used to determine what tabs should be mounted during
        // the swipe.
        activeTabIndex: number;
        // The starting pixel position of the swipe gesture.
        startingPosition: number;
        // The current pixel position of the swipe gesture, and
        // by extension the horizontal transform of the tabs.
        // 0 is the far left of the tab container.
        // This will be null until the first movement event.
        position: number | null;
      }
    | {
        // The user clicked or tapped on the tab strip.
        state: 'tabchange';
        // The index of the tab that we're switching away from.
        activeTabIndex: number;
        // The index of the tab that we're switching to.
        newTabIndex: number;
        // Whether the slide transition has started playing yet.
        // This is initially false to allow the new tab to be mounted
        // and the container transform to apply, and becomes true
        // once the transition starts.
        settling: boolean;
      }
    | {
        // The user is not switching tabs.
        state: 'idle';
      };

  let { tabs: providedTabs, value = $bindable() }: Props = $props();
  const tabs = $derived(providedTabs.filter((tab) => tab !== null));
  // The index of the active tab. The active tab is the tab whose value is currently
  // selected.
  let activeTabIndex = $derived(tabs.findIndex((tab) => tab.value === value));

  const swipe = new HorizontalSwipe();
  let viewportWidth = $state(0);

  const watchViewportWidth: Attachment<HTMLDivElement> = (viewport) => {
    const observer = new ResizeObserver(() => {
      viewportWidth = viewport.clientWidth;
    });

    observer.observe(viewport);

    return () => {
      observer.disconnect();
      viewportWidth = 0;
    };
  };

  let swipeState = $state<SwipeState>({ state: 'idle' });

  // Whether we've decided on a new tab and are waiting for the
  // browser to finish playing the swipe animation.
  // While settling, we need to keep the visible tabs mounted,
  // but we aren't in control of the tab container's transform.
  const settling = $derived.by(() => {
    switch (swipeState.state) {
      case 'gesture': {
        return !swipe.active;
      }
      case 'tabchange': {
        return swipeState.settling;
      }
      case 'idle': {
        return false;
      }
    }
  });

  // The current horizontal transform of the tab container.
  const swipePosition = $derived.by(() => {
    switch (swipeState.state) {
      case 'gesture': {
        return swipeState.position;
      }
      case 'tabchange': {
        const goingToRight = swipeState.activeTabIndex <= swipeState.newTabIndex;
        const startPosition = goingToRight ? 0 : viewportWidth;
        const endPosition = goingToRight ? viewportWidth : 0;

        if (!swipeState.settling) {
          return startPosition;
        } else {
          return endPosition;
        }
      }
      case 'idle': {
        return null;
      }
    }
  });

  /**
   * Returns an array containing the provided tab index, as well as the indices
   * of the tabs to its left and right if they exist.
   * @param tab
   */
  function tabCenteredWindow(tab: number) {
    return tabs
      .map((_, index) => index)
      .slice(Math.max(0, tab - 1), Math.min(tabs.length - 1, tab + 1) + 1);
  }

  // An array representing the currently mounted tabs and their
  // positions in the tab container.
  const tabSwipeWindow = $derived.by(() => {
    switch (swipeState.state) {
      case 'gesture': {
        if (swipeState.position !== null) {
          return tabCenteredWindow(swipeState.activeTabIndex);
        } else {
          return [swipeState.activeTabIndex];
        }
      }
      case 'tabchange': {
        return [swipeState.activeTabIndex, swipeState.newTabIndex].slice().sort();
      }
      case 'idle': {
        return [activeTabIndex];
      }
    }
  });

  const tabIsMounted = $derived(tabs.map((_, index) => tabSwipeWindow.includes(index)));
  const totalMountedTabs = $derived(tabIsMounted.filter((i) => i).length);

  function handleTouchStart(event: TouchEvent) {
    if (viewportWidth === 0) {
      return;
    }

    const swipeStartingPosition =
      tabCenteredWindow(activeTabIndex).indexOf(activeTabIndex) * viewportWidth;

    if (swipe.start(event, -swipeStartingPosition)) {
      swipeState = {
        state: 'gesture',
        activeTabIndex,
        startingPosition: swipeStartingPosition,
        position: null,
      };
    }
  }

  function handleTouchMove(event: TouchEvent) {
    if (swipeState.state === 'gesture') {
      const maxSwipeOffset = (tabSwipeWindow.length - 1) * viewportWidth;

      const next = swipe.move(event, (x) => clamp(x, -maxSwipeOffset, 0));
      if (next !== undefined) {
        if (swipeState.position === null) {
          swipeState.position = swipeState.startingPosition;
        } else {
          swipeState.position = -next;
        }
      } else if (swipeState.position === null && swipe.vertical) {
        // We've determined that this gesture is not a valid horizontal swipe,
        // we can abort swiping.
        swipe.cancel();
        swipeState = { state: 'idle' };
      }
    }
  }

  function finishGesture(cancelled: boolean) {
    if (swipeState.state === 'gesture') {
      const currentPosition = -swipe.position;
      const result = swipe.finish(cancelled);
      if (!result || !result.handled) {
        swipeState = { state: 'idle' };
        return;
      }

      if (result.handled) {
        const biasDistance =
          SWIPE_DIRECTION_BIAS_FACTOR * viewportWidth * (result.direction === 'right' ? 1 : -1);
        const biasedPosition = currentPosition - biasDistance;
        const tabWindowIndex = Math.round(biasedPosition / viewportWidth);
        const newTabIndex = tabSwipeWindow[tabWindowIndex];
        const targetPosition = viewportWidth * tabWindowIndex;

        value = tabs[newTabIndex].value;

        if (currentPosition == targetPosition) {
          swipeState = { state: 'idle' };
        } else {
          swipeState.position = targetPosition;
        }
      }
    }
  }

  function finishTransition(event: TransitionEvent) {
    if (event.target !== event.currentTarget || event.propertyName !== 'transform') return;

    if (swipeState.state === 'gesture') {
      tabElements[activeTabIndex].scrollIntoView({ behavior: 'smooth', inline: 'center' });
    }

    swipeState = { state: 'idle' };
  }

  const tabElements = $state<HTMLButtonElement[]>([]);
  let tabBounds = $state<Array<{ left: number; width: number }>>([]);

  function updateTabBounds() {
    tabBounds = tabElements.map((tab) => ({
      left: tab.offsetLeft - (tab.parentElement?.scrollLeft ?? 0),
      width: tab.offsetWidth,
    }));
  }

  const watchTabWidth: Attachment<HTMLDivElement> = (strip) => {
    if (tabElements.length !== tabs.length) {
      return;
    }

    const observer = new ResizeObserver(updateTabBounds);

    observer.observe(strip);

    for (const tab of tabElements) {
      observer.observe(tab);
    }

    return () => observer.disconnect();
  };

  function lerp(a: number, b: number, t: number): number {
    return a * (1 - t) + b * t;
  }

  const tabHighlightPosition = $derived.by(() => {
    if (activeTabIndex < 0 || tabBounds.length === 0) {
      return null;
    }

    switch (swipeState.state) {
      case 'gesture': {
        if (swipeState.position === null) {
          return tabBounds[activeTabIndex];
        } else {
          const activeTabIndex = swipeState.activeTabIndex;
          const positionOffset = swipeState.position - swipeState.startingPosition;
          const newTabIndex = clamp(
            activeTabIndex + Math.sign(positionOffset),
            0,
            tabBounds.length - 1
          );
          const startTabSize = tabBounds[activeTabIndex];
          const endTabSize = tabBounds[newTabIndex];
          const interpolationFactor = Math.abs(positionOffset) / viewportWidth;

          return {
            left: lerp(startTabSize.left, endTabSize.left, interpolationFactor),
            width: lerp(startTabSize.width, endTabSize.width, interpolationFactor),
          };
        }
      }
      case 'tabchange': {
        if (swipeState.settling) {
          return tabBounds[swipeState.newTabIndex];
        } else {
          return tabBounds[swipeState.activeTabIndex];
        }
      }
      case 'idle': {
        return tabBounds[activeTabIndex];
      }
    }
  });
</script>

<Tabs.Root
  activationMode="manual"
  {value}
  onValueChange={(newValue) => {
    swipe.cancel();

    const newTabIndex = tabs.findIndex((tab) => tab.value === newValue);

    // First we prepare the change by updating the state with `settling` set to false.
    // This will mount the next tab and activate the transform to keep it out of view.
    swipeState = { state: 'tabchange', activeTabIndex, newTabIndex, settling: false };

    // This nested callback nonsense is necessary to make sure the browser
    // repaints the tab container with the transform active.
    requestAnimationFrame(() => {
      setTimeout(() => {
        // Then on the next frame we set `settling` to true,
        // and the browser starts playing the transition.
        if (swipeState.state === 'tabchange') {
          swipeState.settling = true;
        }

        value = newValue;
      }, 0);
    });
  }}
>
  {#snippet child({ props })}
    <div {...props} class="tabs-viewport" {@attach watchViewportWidth}>
      <Tabs.List>
        {#snippet child({ props })}
          <div {...props} class="tab-strip" {@attach watchTabWidth}>
            <span
              class={['tab-highlight', { settling }]}
              aria-hidden="true"
              hidden={tabHighlightPosition === null}
              style:--highlight-left={`${tabHighlightPosition?.left ?? 0}px`}
              style:--highlight-width={`${tabHighlightPosition?.width ?? 0}px`}
            ></span>
            <div class="tab-scroll" onscroll={updateTabBounds} {@attach scrollHintX}>
              {#each tabs as tab, index (tab.value)}
                <Tabs.Trigger value={tab.value}>
                  {#snippet child({ props })}
                    <button {...props} type="button" class="btn tab" bind:this={tabElements[index]}>
                      {tab.label}
                    </button>
                  {/snippet}
                </Tabs.Trigger>
              {/each}
            </div>
          </div>
        {/snippet}
      </Tabs.List>
      <div
        class={[
          'tabs-track',
          { settling },
          {
            'gesture-active': swipeState.state === 'gesture' && swipeState.position !== null,
          },
        ]}
        style:transform={swipePosition === null
          ? undefined
          : `translate3d(${String(-swipePosition)}px, 0, 0)`}
        style:--tabs-count={totalMountedTabs}
        role="presentation"
        ontouchstart={handleTouchStart}
        ontouchmove={handleTouchMove}
        ontouchend={() => {
          finishGesture(false);
        }}
        ontouchcancel={() => {
          finishGesture(true);
        }}
        ontransitionend={finishTransition}
      >
        {#each tabs as tab, index (tab.value)}
          <Tabs.Content value={tab.value}>
            {#snippet child({ props })}
              {#if tabIsMounted[index]}
                <div
                  {...props}
                  // We don't use bits-ui's visibility logic, so we ignore the
                  // `hidden` value in `props`.
                  hidden={false}
                  class="tabs-content"
                  data-index={index}
                >
                  {@render tab.body()}
                </div>
              {/if}
            {/snippet}
          </Tabs.Content>
        {/each}
      </div>
    </div>
  {/snippet}
</Tabs.Root>

<style>
  .tabs-viewport {
    display: flex;
    flex-direction: column;
    height: 100%;
    touch-action: pan-x;
    width: 100%;
  }

  .tabs-track {
    container-type: size;
    display: flex;
    flex: 1;
    width: calc(100% * var(--tabs-count));
    will-change: transform, width;
  }

  .tabs-content {
    height: 100%;
    overflow-y: auto;
    overscroll-behavior: contain;
    width: 100cqw;
  }

  .tabs-track.gesture-active .tabs-content {
    overflow-y: hidden;
    touch-action: none;
  }

  .tab-strip {
    /* padding: 0 var(--space-100); */
    border-bottom: var(--border-width) solid var(--bg-container-line);
    overflow: visible;
    position: relative;

    --tab-highlight-thickness: 5;
  }

  .tab-scroll {
    display: flex;
    overflow-x: auto;
    overscroll-behavior: none;
    position: relative;
    scrollbar-width: none;
  }

  .tab-scroll::-webkit-scrollbar {
    display: none;
  }

  .tab-highlight {
    background: var(--primary-main);
    border-radius: var(--radius-pill);
    bottom: 0;
    height: calc(var(--border-width) * var(--tab-highlight-thickness));
    inset-inline-start: 0;
    position: absolute;
    translate: var(--highlight-left) calc(50% + 0.5px);
    width: var(--highlight-width);
    z-index: 1;
  }

  .tab {
    background: transparent;
    border: 0;
    color: var(--sec-main);
    cursor: pointer;
    font: inherit;
    font-size: var(--font-size-label);
    font-weight: var(--font-weight-medium);
    margin: 0 var(--space-400);
    min-height: var(--target);
    padding: 0;
  }

  .tab[aria-selected='true'] {
    color: var(--primary-main);
    font-weight: var(--font-weight-bold);
  }

  @media (prefers-reduced-motion: no-preference) {
    :global(html:not([data-reduced-motion='on'])) .tabs-track.settling {
      transition: transform var(--duration-medium) var(--ease-slide);
    }

    :global(html:not([data-reduced-motion='on'])) .tab-highlight.settling {
      transition:
        translate var(--duration-medium) var(--ease-slide),
        width var(--duration-medium) var(--ease-slide);
    }
  }
</style>
