# Gallery and Midjourney checks, 15 December 2026

## Live backend

The deployed function inventory was missing the queue revision query and review
cache backfill. The extension's revision request returned HTTP 400. After the
backend update it returned HTTP 200. No previously deployed functions disappeared.

- The queue returned 1,784,865 JSON bytes for 500 prompts across 92 batches.
  The revision check returned 72 bytes. A single thread returned 21,971 bytes
  for 12 prompts with its chat and no other batches. Its revision matched the
  next poll. These are decoded response sizes. HTTP compression, conditional
  requests and Convex cache hits affect actual billing.
- The same 60 cards in the same order used 174,704 JSON bytes with prompts
  and 112,468 bytes in the slim grid, a 35.6% reduction. The search view
  requests prompt text and opening a card fetches its own prompt.
- The review cache filled 5,113 of 5,113 items in 35 batches. Repeating the
  first 150 items made zero writes. Media changes clear matching cache entries.
- In the read-count tests, an idle inbox checks one pending asset, a cached
  review page fetches zero asset documents, and the revision query reads one
  queue document in the test account. The prompt bar reads a single thread
  without fetching its chat or enumerating all batches.

The measurements cover individual requests. Monthly billing depends on query
frequency, documents read and cache hits.

## Mobile page checks

Local production builds of a2809ca and this change, Chrome at 390 × 844,
signed out. Each page returned HTTP 200 without a page exception. The world
route displayed the public collection. The other routes displayed their
sign-in screens. Private queue and grid measurements above use authenticated
requests. The builds ran with one worker and the project TypeScript check
ran separately.

The columns show before → after. Script and style bytes include response
headers. Convex bytes count incoming WebSocket frames during the initial
five-second sample after load. Mobile Lighthouse scores for Tasks and Inbox are medians of three
runs after a lower initial score. The others are single runs. Machine load
varied, especially while the baseline ran. These are smoke checks.

| Route | Scripts, B | Styles, B | Convex, B | Lighthouse |
|---|---:|---:|---:|---:|
| `/` | 368098 → 368408 | 48765 | 0 | 72 → 100 |
| `/w/dear-annete` | 196258 → 196108 | 49780 | 10403 | 93 → 94 |
| `/tasks` | 409974 → 410286 | 48765 | 0 | 78 |
| `/inbox` | 373641 → 373973 | 48765 | 0 | 85 → 82 |
| `/skills` | 368098 → 368408 | 48765 | 0 | 99 |
| `/queue` | 386769 → 387070 | 48765 | 0 | 51 → 82 |

The lower Inbox Lighthouse score came from a signed-out page whose largest
element was the local Telegram setup notice. To check for a repeatable delay,
we alternated the order of the two builds across ten pairs in the same Chrome
process, with fresh contexts, caching disabled and 4× CPU throttling. Median
time from navigation to the first paint after that notice became visible was
832.5 ms before and 828 ms after. This check covers the local sign-in state.
It cannot establish the speed of a signed-in Inbox.
