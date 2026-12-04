<script lang="ts">
  import type { MessageGesture } from '../messages/message-gestures';

  interface Props {
    offset: number;
    armed: boolean;
    gesture: MessageGesture;
  }

  let { offset, armed, gesture }: Props = $props();
</script>

<div
  class={['swipe-action', { armed, end: offset < 0 }]}
  aria-hidden="true"
  style:width={`${String(Math.abs(offset))}px`}
  style:transform={`translateX(calc(${String(offset)}px * var(--inline-sign)))`}
>
  <gesture.icon class={gesture.mirrored ? 'mirror-rtl' : undefined} weight="bold" />
</div>

<style>
  .swipe-action {
    align-items: center;
    bottom: 0;
    color: var(--sec-main);
    display: flex;
    inset-inline-end: 0;
    justify-content: center;
    overflow: hidden;
    pointer-events: none;
    position: absolute;
    top: 0;
  }

  .swipe-action.end {
    inset-inline: 0 auto;
  }

  .swipe-action.armed {
    color: var(--primary-main);
  }
</style>
