# Cast comparisons · 16 December 2026

Lighthouse mobile against signed-out production builds on the same laptop. The review route had three runs per build. Its median stayed at 96, with LCP moving from 2.26 to 2.26 seconds and transfer rising by 269 bytes. The latest review scores were 96, 95 and 96.

| Route | Before | After | Transfer after |
| --- | ---: | ---: | ---: |
| / | 69 | 69 | 574 KiB |
| /w/dear-annete | 97 | 94 | 1096 KiB |
| /tasks | 79 | 78 | 617 KiB |
| /inbox | 83 | 82 | 582 KiB |
| /review/[slug] | 96 | 96 | 605 KiB |

The four other routes loaded identical script paths before and after. The world page transferred 389 KiB of images on the baseline run and 544–718 KiB in three follow-up runs. The other routes differed by at most 11 bytes. The changed CSS and component load only on review pages. No change to queries, subscriptions or their payloads.

The local owner fixture used two recipes with different lengths. Both images start at the same height on a laptop with the settings collapsed or expanded. At 320, 375 and 390 CSS pixels the sheets stack, both look names fit before the fade and the draft buttons wrap. The reviewer fixture showed no owner settings.
