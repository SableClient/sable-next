import type { TimelineItemView } from '#src/generated/protocol';

type WithoutEdited<T> = T extends unknown ? Omit<T, 'edited'> : never;

export type MediaItem = WithoutEdited<
  Extract<TimelineItemView['content'], { kind: 'image' | 'sticker' | 'video' | 'audio' | 'file' }>
> & {
  eventId: string;
  sender: string;
};
