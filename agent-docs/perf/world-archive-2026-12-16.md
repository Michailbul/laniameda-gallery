# World archives and collection images · 16 December 2026

One Lighthouse mobile run per signed-out route on the local production build.

| Route | Performance | LCP | Transfer | Layout shift |
| --- | ---: | ---: | ---: | ---: |
| / | 100 | 1.4 s | 591 KiB | 0 |
| /w/dear-annete | 99 | 0.8 s | 1,096 KiB | 0 |
| /tasks | 82 | 5.0 s | 635 KiB | 0 |
| /inbox | 85 | 4.4 s | 600 KiB | 0 |

Collection tiles reuse the existing asset response. The owner archive list
omits the stored folder links. Portfolio drops and restores add one boolean
to the existing curation request and recount each affected folder once per batch.

In a signed-in Chrome check on a Dear Annete shelf, all five mounted asset
tiles had zero label rows. Hover retained the action buttons and added no tags.
