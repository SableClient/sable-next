<script lang="ts">
  import { i18n } from '#lib/i18n.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import DialogActions from '#lib/ui/primitives/DialogActions.svelte';
  import DialogFrame from '#lib/ui/primitives/DialogFrame.svelte';

  import FormattedBody from './messages/FormattedBody.svelte';
  import type { MatrixLink } from '../../rooms/matrix-link';
  import { topicToHtml } from '#lib/model/model.js';
  import { scrollHint } from '#lib/ui/scroll-hint.js';
  import '#lib/ui/primitives/dialog-body.css';

  interface Props {
    open: boolean;
    roomName: string;
    topic: string;
    topicHtml: string | null;
    onOpenChange: (open: boolean) => void;
    onMatrixLink?: (link: MatrixLink, anchor: HTMLAnchorElement) => void;
  }

  let { open, roomName, topic, topicHtml, onOpenChange, onMatrixLink }: Props = $props();
</script>

<DialogFrame {open} {onOpenChange} variant="verification" label={i18n.t('room.topicTitle')}>
  <div class="dialog-body topic-dialog">
    <h2>{roomName}</h2>
    <div class="topic-full" {@attach scrollHint}>
      <FormattedBody html={topicHtml ?? topicToHtml(topic)} {onMatrixLink} />
    </div>
    <DialogActions>
      <Button
        variant="ghost"
        onclick={() => {
          onOpenChange(false);
        }}
      >
        {i18n.t('common.close')}
      </Button>
    </DialogActions>
  </div>
</DialogFrame>

<style>
  .topic-dialog {
    gap: var(--space-400);
  }

  h2 {
    font-size: var(--font-size-heading);
    line-height: var(--line-height-heading);
    margin: 0;
  }

  .topic-full {
    color: var(--surface-var-on-container);
    margin: 0;
    overflow-wrap: anywhere;
    overflow-y: auto;
  }
</style>
