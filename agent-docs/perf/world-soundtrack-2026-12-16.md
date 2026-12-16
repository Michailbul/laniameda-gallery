# World soundtrack · 16 December 2026

One Lighthouse mobile run per route against the local production build, signed out.

| Route | Performance | LCP | Transfer | Layout shift |
| --- | ---: | ---: | ---: | ---: |
| / | 100 | 1.2 s | 591 KiB | 0 |
| /w/dear-annete | 98 | 0.9 s | 1,168 KiB | 0 |
| /tasks | 84 | 4.4 s | 635 KiB | 0 |
| /inbox | 87 | 4.1 s | 600 KiB | 0 |

The signed-in world header loads the editor separately (2.2 KiB gzip).
The owner query returns JSON null (4 bytes before transport framing) for
an empty world. A shared soundtrack adds just its URL to the pitch payload.
Chrome reported readyState 0 for the test audio before the first play tap.
Both players use preload="none".
