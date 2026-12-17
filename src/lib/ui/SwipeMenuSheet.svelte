<script lang="ts">
  import CaretDownIcon from 'phosphor-svelte/lib/CaretDownIcon';
  import CaretUpIcon from 'phosphor-svelte/lib/CaretUpIcon';
  import type { Snippet } from 'svelte';

  import BottomSheet from '#lib/ui/primitives/BottomSheet.svelte';

  import type { SwipeMenu } from './swipe-menu.svelte.js';

  interface Props {
    menu: SwipeMenu;
    label: string;
    closeLabel: string;
    children: Snippet<[hovered: string | null]>;
  }

  let { menu, label, closeLabel, children }: Props = $props();

  let list = $state.raw<HTMLUListElement | undefined>(undefined);
  let atTop = $state(true);
  let atBottom = $state(true);

  // The list wraps in reverse, so it starts at the bottom and scrollTop goes negative upward.
  function measure(node: HTMLUListElement): void {
    const offset = Math.abs(node.scrollTop);
    atBottom = offset < 1;
    atTop = node.scrollHeight - node.clientHeight - offset <= 5;
  }

  $effect(() => {
    const direction = menu.scrolling;
    if (!direction || !list) return;
    const target = list;
    const sign = direction === 'up' ? -1 : 1;
    let ticks = 0;
    const interval = setInterval(() => {
      ticks++;
      target.scrollBy({ top: sign * (10 + 2 * Math.min(ticks, 1000)), behavior: 'smooth' });
    }, 100);
    return () => {
      clearInterval(interval);
    };
  });
</script>

<BottomSheet
  bind:open={menu.open}
  {label}
  {closeLabel}
  transparent
  onOpenChange={(open) => {
    if (!open) menu.close();
  }}
>
  <div class="swipe-menu" {@attach menu.register}>
    <div data-swipe-scroll="up" class={['scroll-button', { hidden: atTop }]} aria-hidden="true">
      <CaretUpIcon weight="fill" />
    </div>
    <ul
      bind:this={list}
      class="swipe-menu-items"
      onscroll={(event) => {
        measure(event.currentTarget);
      }}
      {@attach (node: HTMLUListElement) => {
        measure(node);
        const items = new MutationObserver(() => {
          measure(node);
        });
        items.observe(node, { childList: true, subtree: true });
        return () => {
          items.disconnect();
        };
      }}
    >
      <scroll-mark
        aria-hidden="true"
        {@attach (mark: HTMLElement) => {
          mark.scrollIntoView({ behavior: 'instant', block: 'end' });
        }}
      ></scroll-mark>
      {@render children(menu.hovered)}
    </ul>
    <div
      data-swipe-scroll="down"
      class={['scroll-button', { hidden: atBottom }]}
      aria-hidden="true"
    >
      <CaretDownIcon weight="fill" />
    </div>
  </div>
</BottomSheet>

<style>
  .swipe-menu {
    display: flex;
    flex-direction: column;
    gap: var(--space-200);
    height: min(24rem, 60dvh);
    padding: var(--space-050);
    position: relative;
  }

  scroll-mark {
    border: 1px solid transparent;
    bottom: 0;
    position: absolute;
  }

  .swipe-menu-items {
    align-content: flex-start;
    display: flex;
    flex-flow: row wrap-reverse;
    gap: var(--space-200);
    list-style: none;
    margin: 0;
    min-height: 0;
    overflow-y: auto;
    padding: var(--space-200);

    > :global(*) {
      display: flex;
      flex: 1;
      flex-direction: row;
      justify-content: center;
    }
  }

  .scroll-button {
    align-items: center;
    background: var(--overlay);
    border-radius: var(--radius-pill);
    color: white;
    display: flex;
    flex-flow: column nowrap;
    height: 4rem;
    justify-content: center;
    opacity: 1;
    transition-duration: 100ms;
    transition-property: opacity;
  }

  .scroll-button.hidden {
    opacity: 0;
  }
</style>
