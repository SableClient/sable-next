<script lang="ts">
  import type { MemberView, RoomPermissionsView } from '#src/generated/protocol';

  import { useCoreClient } from '#lib/core/context.js';

  import type { PowerLevelTagMap } from '../settings/power-level-tags.js';
  import { findMember } from '#lib/rooms/member-identity.js';
  import MentionProfile from './MentionProfile.svelte';
  import type { RoomMemberProfile } from './room-member-profile.svelte.js';

  interface Props {
    card: RoomMemberProfile;
    roomId: string;
    members: readonly MemberView[];
    permissions: RoomPermissionsView | null;
    powerTags: PowerLevelTagMap | null;
  }

  let { card, roomId, members, permissions, powerTags }: Props = $props();

  const core = useCoreClient();
</script>

<MentionProfile
  open={card.open}
  onOpenChange={(open: boolean) => {
    if (open) card.open = true;
    else card.close();
  }}
  userId={card.userId}
  anchor={card.anchor}
  member={findMember(members, card.userId) ?? null}
  {roomId}
  ownPowerLevel={findMember(members, core.session?.user_id ?? null)?.power_level ?? 0}
  {permissions}
  {powerTags}
  profile={card.profile}
  pmp={card.pmp}
  failed={card.failed}
  onMatrixLink={card.openCardLink}
  onOpenMainAccount={card.openMainAccount}
/>
