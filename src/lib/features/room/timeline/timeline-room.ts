import { createContext } from 'svelte';

import type { MemberView } from '#src/generated/protocol';

import type { TimelineEventIndex } from './timeline-event-index';
import type { TimelineCallbacks } from './timeline-row.svelte';

export interface TimelineRoom {
  readonly roomId: string;
  readonly currentUserId: string | null;
  readonly canRedactOwn: boolean;
  readonly canRedactOthers: boolean;
  readonly canPin: boolean;
  readonly encrypted: boolean | null;
  readonly members: readonly MemberView[];
  readonly events: TimelineEventIndex | undefined;
  readonly callbacks: TimelineCallbacks;
  readonly onMenuOpenChange: ((open: boolean) => void) | undefined;
}

export type TimelineRoomGetters = { [K in keyof TimelineRoom]: () => TimelineRoom[K] };

const [getTimelineRoom, setTimelineRoom, hasTimelineRoom] = createContext<TimelineRoom>();

const STANDALONE: TimelineRoom = {
  roomId: '',
  currentUserId: null,
  canRedactOwn: true,
  canRedactOthers: false,
  canPin: true,
  encrypted: null,
  members: [],
  events: undefined,
  callbacks: {},
  onMenuOpenChange: undefined,
};

export function provideTimelineRoom(getters: TimelineRoomGetters): TimelineRoom {
  return setTimelineRoom({
    get roomId() {
      return getters.roomId();
    },
    get currentUserId() {
      return getters.currentUserId();
    },
    get canRedactOwn() {
      return getters.canRedactOwn();
    },
    get canRedactOthers() {
      return getters.canRedactOthers();
    },
    get canPin() {
      return getters.canPin();
    },
    get encrypted() {
      return getters.encrypted();
    },
    get members() {
      return getters.members();
    },
    get events() {
      return getters.events();
    },
    get callbacks() {
      return getters.callbacks();
    },
    get onMenuOpenChange() {
      return getters.onMenuOpenChange();
    },
  });
}

export function useTimelineRoom(): TimelineRoom {
  return hasTimelineRoom() ? getTimelineRoom() : STANDALONE;
}
