---
"agents": patch
---

Avoid re-reading and decoding the growing SQLite block on every flush for caught-up `Streams.readBatches()` and `Streams.read()` readers.
