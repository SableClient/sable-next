import type { PerMessageProfileView } from '#src/generated/protocol';

export interface ScheduledTarget {
  dueTs: number | null;
  relation?: ScheduledRelation;
}

export interface ScheduledRelation {
  in_reply_to: string | null;
  silent_reply: boolean;
  thread_root: string | null;
}

export interface ComposerContext {
  kind: 'reply' | 'edit' | 'schedule';
  eventId: string;
  timelineItemId?: string;
  sender?: string | null;
  senderId?: string;
  silentReply?: boolean;
  body: string;
  html?: string | null;
  mediaCaption?: boolean;
  forumTitle?: string;
  scheduled?: ScheduledTarget;
  persona?: PerMessageProfileView | null;
}

export function isPlainBody(html: string): boolean {
  return html.trimStart().startsWith('<span data-plain-body');
}

export function formattedForEditing(html: string | null | undefined): string | null {
  if (!html || isPlainBody(html)) return null;
  return html;
}
