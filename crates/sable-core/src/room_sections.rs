//! The sidebar's sections, favourites, space trees and badges, built from the room list rows.

use std::cmp::Reverse;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::Arc;

use icu_normalizer::DecomposingNormalizerBorrowed;
use icu_normalizer::properties::CanonicalCombiningClassMapBorrowed;
use matrix_sdk::ruma::OwnedRoomId;
use sable_model::space_graph::{SpaceGraph, SpaceNode};

use crate::api::rooms::RoomKind;
use crate::notifications::badge::PushBadgeRoom;
use crate::protocol::{
    BadgeModeView, NotificationModeView, RoomBadgeView, RoomListItemView, RoomListOptionsView,
    RoomSectionChange, RoomSectionView, RoomSectionsUpdate, RoomSortView, RoomSpacesView,
    RoomStateView, RoomTag, RoomUnreadView, SpaceChildEdge, SpaceTreeNodeView,
};
use crate::view::list_diff;

pub(crate) const HOME: &str = "home";
pub(crate) const UNSPACED: &str = "unspaced";
pub(crate) const DIRECT: &str = "direct";

type Row = RoomListItemView;

#[derive(Debug, Default)]
pub(crate) struct RoomSections {
    sections: BTreeMap<String, RoomSectionView>,
    badges: BTreeMap<OwnedRoomId, RoomUnreadView>,
    quiet_rooms: Vec<OwnedRoomId>,
    app_badge: u32,
    #[cfg_attr(
        not(any(target_os = "ios", test)),
        expect(dead_code, reason = "only the iOS notification extension reads it")
    )]
    push_badge: BTreeMap<String, PushBadgeRoom>,
    room_spaces: Arc<Vec<RoomSpacesView>>,
    space_inputs: Option<u64>,
}

impl RoomSections {
    #[cfg(test)]
    pub(crate) fn build(rows: &[Row], options: &RoomListOptionsView) -> Self {
        Self::rebuild(rows, options, &Self::default())
    }

    /// Reuses `previous`'s room spaces while nothing they are walked from changed.
    pub(crate) fn rebuild(rows: &[Row], options: &RoomListOptionsView, previous: &Self) -> Self {
        let lists = Lists::new(rows, options);
        let mut sections = BTreeMap::new();
        for section in [lists.home(), lists.unspaced(), lists.direct()] {
            sections.insert(section.key.clone(), section);
        }
        for space in rows.iter().filter(|row| joined(row) && is_space(row)) {
            let section = lists.space(space);
            sections.insert(section.key.clone(), section);
        }

        let mut quiet_rooms: Vec<_> = lists
            .quiet
            .iter()
            .filter_map(|id| OwnedRoomId::try_from(*id).ok())
            .collect();
        quiet_rooms.sort_unstable();
        let badges = rows
            .iter()
            .filter_map(|row| {
                let counts = lists.badge(row);
                (counts != RoomUnreadView::default()).then(|| (row.room_id.clone(), counts))
            })
            .collect();
        let push_badge: BTreeMap<_, _> = rows
            .iter()
            .filter(|row| joined(row) && !row.is_tombstoned && !is_space(row))
            .map(|row| {
                let counts = lists.badge(row);
                let room = PushBadgeRoom {
                    count: counts.notifying.max(counts.highlight),
                    every: lists.badge_mode(row) == Some(BadgeModeView::All),
                };
                (row.room_id.to_string(), room)
            })
            .collect();
        let app_badge = push_badge
            .values()
            .map(|room| room.count)
            .fold(0, u32::saturating_add);

        let space_inputs = Some(space_inputs(rows));
        let room_spaces = if space_inputs == previous.space_inputs {
            Arc::clone(&previous.room_spaces)
        } else {
            Arc::new(lists.graph.room_spaces())
        };

        Self {
            sections,
            badges,
            quiet_rooms,
            app_badge,
            push_badge,
            room_spaces,
            space_inputs,
        }
    }

    #[cfg_attr(
        not(any(target_os = "ios", test)),
        expect(dead_code, reason = "only the iOS notification extension reads it")
    )]
    pub(crate) const fn push_badge(&self) -> &BTreeMap<String, PushBadgeRoom> {
        &self.push_badge
    }

    pub(crate) fn room_spaces(&self) -> Arc<Vec<RoomSpacesView>> {
        Arc::clone(&self.room_spaces)
    }

    pub(crate) fn update(&mut self, next: Self) -> Option<RoomSectionsUpdate> {
        let sections: Vec<_> = next
            .sections
            .values()
            .filter(|section| !self.sections.contains_key(&section.key))
            .cloned()
            .collect();
        let changed = next
            .sections
            .values()
            .filter_map(|section| section_change(self.sections.get(&section.key)?, section))
            .collect();
        let removed: Vec<_> = self
            .sections
            .keys()
            .filter(|key| !next.sections.contains_key(*key))
            .cloned()
            .collect();
        let badges = badge_changes(&self.badges, &next.badges);
        let quiet_rooms = (self.quiet_rooms != next.quiet_rooms).then(|| next.quiet_rooms.clone());
        let app_badge = (self.app_badge != next.app_badge).then_some(next.app_badge);
        let room_spaces = (!Arc::ptr_eq(&self.room_spaces, &next.room_spaces)
            && self.room_spaces != next.room_spaces)
            .then(|| next.room_spaces.to_vec());
        *self = next;

        let update = RoomSectionsUpdate {
            sections,
            changed,
            removed,
            badges,
            quiet_rooms,
            app_badge,
            room_spaces,
        };
        (update != RoomSectionsUpdate::default()).then_some(update)
    }
}

fn section_change(old: &RoomSectionView, new: &RoomSectionView) -> Option<RoomSectionChange> {
    let diff = |old: &[OwnedRoomId], new: &[OwnedRoomId]| list_diff(old, new, |id| id);
    (old != new).then(|| RoomSectionChange {
        key: new.key.clone(),
        favourites: diff(&old.favourites, &new.favourites),
        rooms: diff(&old.rooms, &new.rooms),
        subspaces: (old.subspaces != new.subspaces).then(|| new.subspaces.clone()),
        calendars: diff(&old.calendars, &new.calendars),
        invites: diff(&old.invites, &new.invites),
        unread: new.unread,
        unread_rooms: diff(&old.unread_rooms, &new.unread_rooms),
        descendants: diff(&old.descendants, &new.descendants),
    })
}

fn badge_changes(
    old: &BTreeMap<OwnedRoomId, RoomUnreadView>,
    new: &BTreeMap<OwnedRoomId, RoomUnreadView>,
) -> Vec<RoomBadgeView> {
    let cleared = old
        .keys()
        .filter(|room_id| !new.contains_key(*room_id))
        .map(|room_id| (room_id, RoomUnreadView::default()));
    new.iter()
        .filter(|(room_id, counts)| old.get(*room_id) != Some(*counts))
        .map(|(room_id, counts)| (room_id, *counts))
        .chain(cleared)
        .map(|(room_id, counts)| RoomBadgeView {
            room_id: room_id.clone(),
            counts,
        })
        .collect()
}

const fn joined(row: &Row) -> bool {
    matches!(row.state, RoomStateView::Joined)
}

const fn invited(row: &Row) -> bool {
    matches!(row.state, RoomStateView::Invited)
}

fn space_inputs(rows: &[Row]) -> u64 {
    let mut hasher = DefaultHasher::new();
    for row in rows {
        row.room_id.hash(&mut hasher);
        row.display_name.hash(&mut hasher);
        (is_space(row), joined(row), row.is_tombstoned).hash(&mut hasher);
        for edge in &row.space_children {
            edge.room_id.hash(&mut hasher);
            edge.via.hash(&mut hasher);
            edge.private.hash(&mut hasher);
        }
        row.space_children.len().hash(&mut hasher);
    }
    hasher.finish()
}

fn is_space(row: &Row) -> bool {
    row.room_kind == Some(RoomKind::Space)
}

fn favourite(row: &Row) -> bool {
    row.tags.iter().any(|tag| matches!(tag, RoomTag::Favourite))
}

const fn has_unread(counts: RoomUnreadView) -> bool {
    counts.unread > 0 || counts.highlight > 0 || counts.marked
}

const fn add_unread(total: &mut RoomUnreadView, counts: RoomUnreadView) {
    total.unread = total.unread.saturating_add(counts.unread);
    total.notifying = total.notifying.saturating_add(counts.notifying);
    total.highlight = total.highlight.saturating_add(counts.highlight);
    total.marked |= counts.marked;
}

/// `None` for a muted room.
fn badge_mode(
    row: &Row,
    quiet: bool,
    shown: bool,
    options: &RoomListOptionsView,
) -> Option<BadgeModeView> {
    let mode = match row.notification.room {
        Some(NotificationModeView::Mute) => return None,
        Some(NotificationModeView::All) => BadgeModeView::All,
        Some(NotificationModeView::Mentions) => BadgeModeView::Mentions,
        None if row.is_direct => options.badge_default_direct,
        None => options.badge_default_group,
    };
    Some(match (quiet || mode == BadgeModeView::Quiet, shown) {
        (true, true) => BadgeModeView::Mentions,
        (true, false) => BadgeModeView::Quiet,
        (false, _) => mode,
    })
}

/// A muted room's counts are already empty.
fn badge_counts(
    row: &Row,
    quiet: bool,
    shown: bool,
    options: &RoomListOptionsView,
) -> RoomUnreadView {
    let counts = row.counts;
    let Some(mode) = badge_mode(row, quiet, shown, options) else {
        return counts;
    };
    match mode {
        BadgeModeView::Quiet => RoomUnreadView {
            unread: counts.highlight,
            notifying: 0,
            ..counts
        },
        BadgeModeView::Mentions => RoomUnreadView {
            notifying: 0,
            ..counts
        },
        BadgeModeView::All => RoomUnreadView {
            notifying: counts.notifying.max(counts.unread),
            ..counts
        },
    }
}

/// Case and accents aside, like a base-sensitivity `localeCompare`.
fn name_key(name: &str) -> String {
    let combining = CanonicalCombiningClassMapBorrowed::new();
    DecomposingNormalizerBorrowed::new_nfd()
        .normalize_iter(name.chars())
        .filter(|c| combining.get_u8(*c) == 0)
        .flat_map(char::to_lowercase)
        .collect()
}

struct Lists<'a> {
    options: &'a RoomListOptionsView,
    rows: &'a [Row],
    by_id: HashMap<&'a str, &'a Row>,
    position: HashMap<&'a str, usize>,
    quiet: HashSet<&'a str>,
    claimed: HashSet<&'a str>,
    graph: SpaceGraph<'a>,
}

impl<'a> Lists<'a> {
    fn new(rows: &'a [Row], options: &'a RoomListOptionsView) -> Self {
        let by_id: HashMap<_, _> = rows.iter().map(|row| (row.room_id.as_str(), row)).collect();
        let position = rows
            .iter()
            .enumerate()
            .map(|(index, row)| (row.room_id.as_str(), index))
            .collect();

        let mut quiet = HashSet::new();
        let mut stack: Vec<&str> = options.quiet_rooms.iter().map(|id| id.as_str()).collect();
        while let Some(room_id) = stack.pop() {
            if !quiet.insert(room_id) {
                continue;
            }
            if let Some(row) = by_id.get(room_id) {
                stack.extend(row.space_children.iter().map(|edge| edge.room_id.as_str()));
            }
        }

        let claimed = rows
            .iter()
            .filter(|row| is_space(row) && joined(row) && !row.is_tombstoned)
            .flat_map(|space| &space.space_children)
            .filter(|edge| edge.lists_room())
            .map(|edge| edge.room_id.as_str())
            .collect();

        let graph = SpaceGraph::new(
            rows.iter()
                .map(|row| SpaceNode {
                    room_id: row.room_id.as_str(),
                    display_name: &row.display_name,
                    is_space: is_space(row),
                    joined: joined(row),
                    tombstoned: row.is_tombstoned,
                    children: &row.space_children,
                })
                .collect(),
        );

        Self {
            options,
            rows,
            by_id,
            position,
            quiet,
            claimed,
            graph,
        }
    }

    fn badge(&self, row: &Row) -> RoomUnreadView {
        badge_counts(
            row,
            self.quiet.contains(row.room_id.as_str()),
            self.options.shown_rooms.contains(&row.room_id),
            self.options,
        )
    }

    fn badge_mode(&self, row: &Row) -> Option<BadgeModeView> {
        badge_mode(
            row,
            self.quiet.contains(row.room_id.as_str()),
            self.options.shown_rooms.contains(&row.room_id),
            self.options,
        )
    }

    fn grouped(&self, key: &str) -> bool {
        !self
            .options
            .ungrouped_favourites
            .iter()
            .any(|view| view == key)
    }

    fn sort(&self, rows: &mut [&'a Row], sort: RoomSortView) {
        match sort {
            RoomSortView::Recent => {
                rows.sort_by_key(|row| self.position.get(row.room_id.as_str()).copied());
            }
            RoomSortView::UnreadFirst => {
                rows.sort_by_key(|row| {
                    (
                        !has_unread(self.badge(row)),
                        self.position.get(row.room_id.as_str()).copied(),
                    )
                });
            }
            RoomSortView::NameAsc => {
                rows.sort_by_cached_key(|row| name_key(&row.display_name));
            }
            RoomSortView::NameDesc => {
                rows.sort_by_cached_key(|row| Reverse(name_key(&row.display_name)));
            }
        }
    }

    fn listed(&self, keep: impl Fn(&Row) -> bool) -> Vec<&'a Row> {
        self.rows
            .iter()
            .filter(|row| joined(row) && !row.is_tombstoned && keep(row))
            .collect()
    }

    fn invites(&self, keep: impl Fn(&Row) -> bool) -> Vec<OwnedRoomId> {
        self.rows
            .iter()
            .filter(|row| invited(row) && keep(row))
            .map(|row| row.room_id.clone())
            .collect()
    }

    fn home(&self) -> RoomSectionView {
        let listed = self.listed(|row| !is_space(row));
        self.flat(HOME, listed, self.options.room_sort, self.invites(|_| true))
    }

    fn unspaced(&self) -> RoomSectionView {
        let unspaced = |row: &Row| !row.is_direct && !self.claimed.contains(row.room_id.as_str());
        let listed = self.listed(|row| !is_space(row) && unspaced(row));
        self.flat(
            UNSPACED,
            listed,
            self.options.room_sort,
            self.invites(unspaced),
        )
    }

    fn direct(&self) -> RoomSectionView {
        let listed = self.listed(|row| row.is_direct);
        self.flat(
            DIRECT,
            listed,
            self.options.direct_sort,
            self.invites(|row| row.is_direct),
        )
    }

    fn unread<'r>(
        &self,
        rows: impl IntoIterator<Item = &'r &'r Row>,
    ) -> (RoomUnreadView, Vec<OwnedRoomId>) {
        let mut unread = RoomUnreadView::default();
        let mut unread_rooms = Vec::new();
        for row in rows {
            let counts = self.badge(row);
            add_unread(&mut unread, counts);
            if has_unread(counts) {
                unread_rooms.push(row.room_id.clone());
            }
        }
        (unread, unread_rooms)
    }

    fn flat(
        &self,
        key: &str,
        mut listed: Vec<&'a Row>,
        sort: RoomSortView,
        invites: Vec<OwnedRoomId>,
    ) -> RoomSectionView {
        self.sort(&mut listed, sort);
        let grouped = self.grouped(key);
        let (favourites, rooms): (Vec<_>, Vec<_>) = listed
            .into_iter()
            .partition(|row| grouped && favourite(row));

        let (unread, unread_rooms) = self.unread(favourites.iter().chain(&rooms));

        RoomSectionView {
            key: key.to_owned(),
            favourites: favourites.iter().map(|row| row.room_id.clone()).collect(),
            rooms: rooms.iter().map(|row| row.room_id.clone()).collect(),
            subspaces: Vec::new(),
            calendars: Vec::new(),
            invites,
            unread,
            unread_rooms,
            descendants: Vec::new(),
        }
    }

    fn space(&self, space: &'a Row) -> RoomSectionView {
        let key = space.room_id.as_str();
        let mut tree = SpaceTree::new(&self.by_id, self.options.subspace_depth).build(space);
        let sort = self
            .options
            .space_sorts
            .get(key)
            .copied()
            .unwrap_or(self.options.space_sort)
            .room_sort();
        if let Some(sort) = sort {
            self.sort_tree(&mut tree, sort);
        }
        let calendars = tree
            .iter()
            .filter_map(|node| match node {
                SpaceTreeNodeView::Room { room_id, .. } => Some(room_id),
                _ => None,
            })
            .filter(|room_id| {
                self.by_id
                    .get(room_id.as_str())
                    .is_some_and(|row| row.room_kind == Some(RoomKind::Calendar))
            })
            .cloned()
            .collect();

        let grouped = self.grouped(key);
        let mut favourites = Vec::new();
        if grouped {
            let mut seen = HashSet::new();
            tree_rooms(&tree, &mut |room_id| {
                if let Some(row) = self.by_id.get(room_id.as_str())
                    && favourite(row)
                    && seen.insert(room_id.as_str())
                {
                    favourites.push(*row);
                }
            });
            self.sort(&mut favourites, sort.unwrap_or(self.options.room_sort));
        }
        if grouped {
            self.remove_favourites(&mut tree);
        }
        let (rooms, subspaces): (Vec<_>, Vec<_>) = tree
            .into_iter()
            .partition(|node| matches!(node, SpaceTreeNodeView::Room { .. }));
        let rooms = rooms
            .into_iter()
            .filter_map(|node| match node {
                SpaceTreeNodeView::Room { room_id, .. } => Some(room_id),
                _ => None,
            })
            .collect();

        let children: HashSet<_> = space
            .space_children
            .iter()
            .map(|edge| edge.room_id.as_str())
            .collect();
        let (unread, unread_rooms, descendants) = self.space_totals(space);

        RoomSectionView {
            key: key.to_owned(),
            favourites: favourites.iter().map(|row| row.room_id.clone()).collect(),
            rooms,
            subspaces,
            calendars,
            invites: self.invites(|row| children.contains(row.room_id.as_str())),
            unread,
            unread_rooms,
            descendants,
        }
    }

    /// Subspaces keep their canonical place below the rooms.
    fn sort_tree(&self, nodes: &mut [SpaceTreeNodeView], sort: RoomSortView) {
        let mut rows: Vec<&'a Row> = nodes
            .iter()
            .filter_map(|node| match node {
                SpaceTreeNodeView::Room { room_id, .. } => {
                    self.by_id.get(room_id.as_str()).copied()
                }
                _ => None,
            })
            .collect();
        self.sort(&mut rows, sort);
        let rank: HashMap<&str, usize> = rows
            .iter()
            .enumerate()
            .map(|(index, row)| (row.room_id.as_str(), index))
            .collect();
        nodes.sort_by_key(|node| match node {
            SpaceTreeNodeView::Room { room_id, .. } => (false, rank.get(room_id.as_str()).copied()),
            _ => (true, None),
        });
        for node in nodes {
            if let SpaceTreeNodeView::Category { children, .. } = node {
                self.sort_tree(children, sort);
            }
        }
    }

    fn remove_favourites(&self, nodes: &mut Vec<SpaceTreeNodeView>) {
        nodes.retain_mut(|node| match node {
            SpaceTreeNodeView::Room { room_id, .. } => !self
                .by_id
                .get(room_id.as_str())
                .is_some_and(|row| favourite(row)),
            SpaceTreeNodeView::Link { .. } => true,
            SpaceTreeNodeView::Category { children, .. } => {
                self.remove_favourites(children);
                !children.is_empty()
            }
        });
    }

    fn space_totals(&self, space: &Row) -> (RoomUnreadView, Vec<OwnedRoomId>, Vec<OwnedRoomId>) {
        let descendants: Vec<&Row> = self
            .graph
            .joined_space_rooms(space.room_id.as_str())
            .into_iter()
            .filter_map(|room_id| self.by_id.get(room_id).copied())
            .collect();

        let (unread, unread_rooms) = self.unread(&descendants);
        let descendants = descendants.iter().map(|row| row.room_id.clone()).collect();
        (unread, unread_rooms, descendants)
    }
}

fn tree_rooms<'n>(nodes: &'n [SpaceTreeNodeView], visit: &mut impl FnMut(&'n OwnedRoomId)) {
    for node in nodes {
        match node {
            SpaceTreeNodeView::Room { room_id, .. } => visit(room_id),
            SpaceTreeNodeView::Category { children, .. } => tree_rooms(children, visit),
            SpaceTreeNodeView::Link { .. } => {}
        }
    }
}

struct SpaceTree<'a, 't> {
    by_id: &'t HashMap<&'a str, &'a Row>,
    limit: u32,
    holding: HashMap<&'a str, bool>,
}

impl<'a, 't> SpaceTree<'a, 't> {
    fn new(by_id: &'t HashMap<&'a str, &'a Row>, limit: u32) -> Self {
        Self {
            by_id,
            limit,
            holding: HashMap::new(),
        }
    }

    fn child(&self, edge: &SpaceChildEdge) -> Option<&'a Row> {
        self.by_id
            .get(edge.room_id.as_str())
            .copied()
            .filter(|row| joined(row) && !(is_space(row) && row.is_tombstoned))
    }

    fn build(mut self, root: &'a Row) -> Vec<SpaceTreeNodeView> {
        self.walk(root, 0, &[root.room_id.as_str()])
    }

    fn holds_room(&mut self, space: &'a Row, seen: &mut HashSet<&'a str>) -> bool {
        let id = space.room_id.as_str();
        if let Some(known) = self.holding.get(id) {
            return *known;
        }
        if !seen.insert(id) {
            return false;
        }
        let mut holds = false;
        for edge in &space.space_children {
            let Some(child) = self.child(edge) else {
                continue;
            };
            if !is_space(child) || self.holds_room(child, seen) {
                holds = true;
                break;
            }
        }
        seen.remove(id);
        self.holding.insert(id, holds);
        holds
    }

    fn walk(&mut self, space: &'a Row, depth: u32, ancestry: &[&'a str]) -> Vec<SpaceTreeNodeView> {
        let indent = depth.saturating_sub(1);
        let path = |room_id: &str| {
            let mut parts = ancestry.to_vec();
            parts.push(room_id);
            parts.join("/")
        };
        let mut nodes = Vec::new();

        for edge in &space.space_children {
            let Some(room) = self.child(edge) else {
                continue;
            };
            if is_space(room) {
                continue;
            }
            nodes.push(SpaceTreeNodeView::Room {
                room_id: room.room_id.clone(),
                key: path(room.room_id.as_str()),
                depth: indent,
            });
        }

        for edge in &space.space_children {
            let Some(child) = self.child(edge) else {
                continue;
            };
            let id = child.room_id.as_str();
            if !is_space(child) || ancestry.contains(&id) {
                continue;
            }
            if !self.holds_room(child, &mut HashSet::new()) {
                continue;
            }
            let child_depth = depth + 1;
            let key = path(id);
            if child_depth >= self.limit {
                nodes.push(SpaceTreeNodeView::Link {
                    room_id: child.room_id.clone(),
                    key,
                    depth: indent,
                });
            } else {
                let mut nested = ancestry.to_vec();
                nested.push(id);
                nodes.push(SpaceTreeNodeView::Category {
                    room_id: child.room_id.clone(),
                    key,
                    depth: indent,
                    children: self.walk(child, child_depth, &nested),
                });
            }
        }

        nodes
    }
}

#[cfg(test)]
#[path = "room_sections_tests.rs"]
mod tests;
