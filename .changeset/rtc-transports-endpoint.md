---
default: patch
---

Calls find their server through the MatrixRTC transports endpoint only, as MSC4143 now specifies, and no longer read the obsolete `.well-known` call server entry.
