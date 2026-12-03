export type RoomSort = 'recent' | 'unread-first' | 'name-asc' | 'name-desc';
export type SpaceSort = 'canonical' | RoomSort;

export const ROOM_SORTS: readonly RoomSort[] = ['recent', 'unread-first', 'name-asc', 'name-desc'];
export const SPACE_SORTS: readonly SpaceSort[] = ['canonical', ...ROOM_SORTS];

export const ROOM_SORT_LABELS: Record<SpaceSort, string> = {
  canonical: 'nav.sortSpaceOrder',
  recent: 'nav.sortRecent',
  'unread-first': 'nav.sortUnreadFirst',
  'name-asc': 'common.sortNameAsc',
  'name-desc': 'common.sortNameDesc',
};
