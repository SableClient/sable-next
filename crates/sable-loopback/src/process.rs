use std::collections::HashMap;
use std::hash::BuildHasher;

pub struct Process {
    pub parent: Option<u32>,
    pub name: String,
}

#[must_use]
pub fn descends_from<S: BuildHasher>(
    pid: u32,
    ancestor: u32,
    processes: &HashMap<u32, Process, S>,
) -> bool {
    let mut current = pid;
    for _ in 0..processes.len() {
        let Some(parent) = processes.get(&current).and_then(|process| process.parent) else {
            return false;
        };
        if parent == ancestor {
            return true;
        }
        current = parent;
    }
    false
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::{Process, descends_from};

    fn table(entries: &[(u32, Option<u32>, &str)]) -> HashMap<u32, Process> {
        entries
            .iter()
            .map(|&(pid, parent, name)| {
                (
                    pid,
                    Process {
                        parent,
                        name: name.to_owned(),
                    },
                )
            })
            .collect()
    }

    #[test]
    fn descent_follows_the_parent_chain_across_names() {
        let processes = table(&[
            (1, None, "sable.exe"),
            (2, Some(1), "msedgewebview2.exe"),
            (3, Some(2), "msedgewebview2.exe"),
            (9, None, "spotify.exe"),
        ]);
        assert!(descends_from(3, 1, &processes));
        assert!(!descends_from(9, 1, &processes));
        assert!(!descends_from(1, 1, &processes));
    }
}
