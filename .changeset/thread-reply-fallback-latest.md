---
default: patch
---

Thread messages that aren't replies now point their reply fallback at the latest message in the thread instead of the thread root, so clients without thread support show the right context.
