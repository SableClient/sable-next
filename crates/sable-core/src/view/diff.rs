use std::hash::Hash;

use matrix_sdk_ui::eyeball_im;
use similar::{Algorithm, DiffTag, capture_diff_slices};

use crate::protocol::VectorDiff;

/// Keeps a copy of a list in step with the diffs sent for it.
pub(crate) fn apply_diff<T: Clone>(items: &mut Vec<T>, diff: &VectorDiff<T>) {
    match diff {
        VectorDiff::Append { values } => items.extend(values.iter().cloned()),
        VectorDiff::Clear => items.clear(),
        VectorDiff::PushFront { value } => items.insert(0, value.clone()),
        VectorDiff::PushBack { value } => items.push(value.clone()),
        VectorDiff::PopFront => {
            if !items.is_empty() {
                items.remove(0);
            }
        }
        VectorDiff::PopBack => {
            items.pop();
        }
        VectorDiff::Insert { index, value } => {
            items.insert((*index).min(items.len()), value.clone());
        }
        VectorDiff::Set { index, value } => {
            if let Some(slot) = items.get_mut(*index) {
                *slot = value.clone();
            }
        }
        VectorDiff::Remove { index } => {
            if *index < items.len() {
                items.remove(*index);
            }
        }
        VectorDiff::Truncate { length } => items.truncate(*length),
        VectorDiff::Reset { values } => values.clone_into(items),
    }
}

/// The diffs that turn `old` into `new`, where `key` tells the rows apart.
pub(crate) fn list_diff<T: Clone + PartialEq, K: Eq + Hash + ?Sized>(
    old: &[T],
    new: &[T],
    key: impl Fn(&T) -> &K,
) -> Vec<VectorDiff<T>> {
    let old_keys: Vec<&K> = old.iter().map(&key).collect();
    let new_keys: Vec<&K> = new.iter().map(&key).collect();
    let mut rows = old.iter();
    let mut values = new.iter().enumerate();
    let mut diffs = Vec::new();
    for op in capture_diff_slices(Algorithm::Myers, &old_keys, &new_keys) {
        let (tag, before, after) = op.as_tag_tuple();
        if tag == DiffTag::Equal {
            for ((index, value), row) in values.by_ref().zip(rows.by_ref()).take(after.len()) {
                if row != value {
                    diffs.push(VectorDiff::Set {
                        index,
                        value: value.clone(),
                    });
                }
            }
        } else {
            for _ in rows.by_ref().take(before.len()) {
                diffs.push(VectorDiff::Remove { index: after.start });
            }
            for (index, value) in values.by_ref().take(after.len()) {
                diffs.push(VectorDiff::Insert {
                    index,
                    value: value.clone(),
                });
            }
        }
    }
    if !diffs.is_empty() && diffs.len() >= new.len() {
        return vec![VectorDiff::Reset {
            values: new.to_vec(),
        }];
    }
    diffs
}

#[must_use]
pub fn map_diff<T, U>(
    diff: eyeball_im::VectorDiff<T>,
    mut map: impl FnMut(&T) -> U,
) -> VectorDiff<U> {
    use eyeball_im::VectorDiff as In;

    match diff {
        In::Append { values } => VectorDiff::Append {
            values: values.iter().map(&mut map).collect(),
        },
        In::Clear => VectorDiff::Clear,
        In::PushFront { value } => VectorDiff::PushFront { value: map(&value) },
        In::PushBack { value } => VectorDiff::PushBack { value: map(&value) },
        In::PopFront => VectorDiff::PopFront,
        In::PopBack => VectorDiff::PopBack,
        In::Insert { index, value } => VectorDiff::Insert {
            index,
            value: map(&value),
        },
        In::Set { index, value } => VectorDiff::Set {
            index,
            value: map(&value),
        },
        In::Remove { index } => VectorDiff::Remove { index },
        In::Truncate { length } => VectorDiff::Truncate { length },
        In::Reset { values } => VectorDiff::Reset {
            values: values.iter().map(&mut map).collect(),
        },
    }
}

pub(crate) fn diff_values<T>(diff: &eyeball_im::VectorDiff<T>) -> Vec<&T> {
    use eyeball_im::VectorDiff as In;

    match diff {
        In::Append { values } | In::Reset { values } => values.iter().collect(),
        In::PushFront { value }
        | In::PushBack { value }
        | In::Insert { value, .. }
        | In::Set { value, .. } => vec![value],
        In::Clear | In::PopFront | In::PopBack | In::Remove { .. } | In::Truncate { .. } => {
            Vec::new()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn turned(old: &[(u8, u8)], new: &[(u8, u8)]) -> usize {
        let diffs = list_diff(old, new, |row| &row.0);
        let mut rows = old.to_vec();
        for diff in &diffs {
            apply_diff(&mut rows, diff);
        }
        assert_eq!(rows, new);
        diffs.len()
    }

    #[test]
    fn a_list_diff_sends_only_the_rows_that_changed() {
        let old = [(1, 0), (2, 0), (3, 0), (4, 0)];
        assert_eq!(turned(&old, &old), 0);
        assert_eq!(turned(&old, &[(1, 0), (2, 1), (3, 0), (4, 0)]), 1);
        assert_eq!(turned(&old, &[(9, 0), (1, 0), (2, 0), (3, 0), (4, 0)]), 1);
        assert_eq!(turned(&old, &[(9, 0), (1, 0), (2, 0), (3, 1)]), 3);
    }

    #[test]
    fn a_list_diff_sends_a_moved_row_once() {
        let old = [(1, 0), (2, 0), (3, 0), (4, 0), (5, 0)];
        assert_eq!(turned(&old, &[(4, 1), (1, 0), (2, 0), (3, 0), (5, 0)]), 2);
        assert_eq!(turned(&old, &[(1, 0), (3, 0), (4, 0), (5, 0), (2, 0)]), 2);
    }

    #[test]
    fn a_list_diff_survives_a_reorder_and_empties() {
        turned(&[(1, 0), (2, 0), (3, 0)], &[(3, 0), (1, 1), (2, 0)]);
        assert_eq!(turned(&[(1, 0), (2, 0)], &[]), 1);
        assert_eq!(turned(&[(1, 0), (2, 0)], &[(3, 0), (4, 0)]), 1);
        assert_eq!(turned(&[], &[]), 0);
        assert_eq!(turned(&[], &[(1, 0)]), 1);
    }
}
