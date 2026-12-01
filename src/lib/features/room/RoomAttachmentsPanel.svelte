<script lang="ts">
  import type { MemberView, RoomAttachmentKind } from '#src/generated/protocol';
  import type { MatrixLink } from '#lib/rooms/matrix-link.js';
  import { i18n } from '#lib/i18n.js';

  import RoomAttachments from './media/RoomAttachments.svelte';
  import RoomSidePanel from './RoomSidePanel.svelte';
  import Tabs from '#lib/ui/Tabs.svelte';

  interface Props {
    roomId: string;
    members: readonly MemberView[];
    onJump: (eventId: string) => void;
    onMatrixLink?: (link: MatrixLink, anchor: HTMLAnchorElement) => void;
    modal?: boolean;
    onClose: () => void;
  }

  let { roomId, members, onJump, onMatrixLink, modal = false, onClose }: Props = $props();

  let kind = $state('media');
</script>

{#snippet attachments(kind: RoomAttachmentKind)}
  <RoomAttachments {kind} {roomId} {members} {modal} {onJump} {onMatrixLink} {onClose} />
{/snippet}

{#snippet media()}
  {@render attachments('media')}
{/snippet}

{#snippet file()}
  {@render attachments('file')}
{/snippet}

{#snippet link()}
  {@render attachments('link')}
{/snippet}

<RoomSidePanel
  title={i18n.t('timeline.attachmentsTitle')}
  closeLabel={i18n.t('timeline.attachmentsClose')}
  resizeLabel={i18n.t('timeline.attachmentsResize')}
  widthKey="sable-attachments-width"
  width={22}
  body="flush"
  {modal}
  {onClose}
>
  <Tabs
    bind:value={kind}
    tabs={[
      {
        label: i18n.t('timeline.attachmentsMedia'),
        value: 'media',
        body: media,
      },
      {
        label: i18n.t('timeline.attachmentsFiles'),
        value: 'file',
        body: file,
      },
      {
        label: i18n.t('timeline.attachmentsLinks'),
        value: 'link',
        body: link,
      },
    ]}
  />
</RoomSidePanel>
