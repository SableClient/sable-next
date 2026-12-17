import type { MessageShieldCode, TimelineItemView } from '#src/generated/protocol';

type Translate = (key: string, options?: Record<string, unknown>) => string;

export const SHIELD_KEYS: Record<MessageShieldCode, string> = {
  authenticity_not_guaranteed: 'authenticityNotGuaranteed',
  unknown_device: 'unknownDevice',
  unsigned_device: 'unsignedDevice',
  unverified_identity: 'unverifiedIdentity',
  verification_violation: 'verificationViolation',
  mismatched_sender: 'mismatchedSender',
  sent_in_clear: 'sentInClear',
};

export interface MessageSummaryInput {
  item: TimelineItemView;
  replySender: string | null;
  linkPreviewTitles: readonly string[];
  shieldShown: boolean;
}

function attachmentNames(content: TimelineItemView['content']): string[] {
  switch (content.kind) {
    case 'image':
    case 'video':
    case 'audio':
    case 'file':
      return [content.filename];
    case 'gallery':
      return content.items.map((entry) => entry.filename);
    default:
      return [];
  }
}

export function messageSummary(
  { item, replySender, linkPreviewTitles, shieldShown }: MessageSummaryInput,
  t: Translate
): string {
  const parts: string[] = [];
  if (replySender !== null) parts.push(t('timeline.summaryReplyingTo', { name: replySender }));
  if (item.content.kind === 'message' && item.content.edited)
    parts.push(t('timeline.summaryEdited'));
  const names = attachmentNames(item.content);
  if (names.length > 0) {
    parts.push(t('timeline.summaryAttachments', { count: names.length, names: names.join(', ') }));
  }
  if (linkPreviewTitles.length > 0) {
    parts.push(t('timeline.summaryLinkPreview', { titles: linkPreviewTitles.join(', ') }));
  }
  if (item.thread_summary !== null && item.thread_summary.num_replies > 0) {
    parts.push(t('timeline.summaryThread', { count: item.thread_summary.num_replies }));
  }
  const reactions = item.reactions.reduce((total, group) => total + group.senders.length, 0);
  if (reactions > 0) parts.push(t('timeline.summaryReactions', { count: reactions }));
  if (shieldShown && item.shield !== null) {
    parts.push(t(`timeline.shield.title.${SHIELD_KEYS[item.shield.code]}`));
  }
  return parts.join(', ');
}
