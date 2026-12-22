---
default: patch
---

Starting the app uses less CPU: search waits up to 15 seconds for the first sync to settle, and no longer processes deleted messages again on every start.
