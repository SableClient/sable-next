---
default: patch
---

Fix the search index crawler stopping at a page of history the server returned empty, which left older encrypted messages unindexed until the next restart.
