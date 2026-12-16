# Character review · 16 December 2026

Lighthouse mobile against local signed-out production builds. One run per route, with two more runs of the review page to check timing variance. Review scores were 92, 96 and 96. The table uses the median for that page.

| Route | Before | After | LCP | Transfer |
| --- | ---: | ---: | ---: | ---: |
| / | 69 | 69 | 5.7 s | 574 KiB |
| /w/dear-annete | 96 | 97 | 2.1 s | 874 KiB |
| /tasks | 78 | 79 | 5.4 s | 617 KiB |
| /inbox | 81 | 83 | 4.5 s | 582 KiB |
| /review/[slug] | 95 | 96 | 2.3 s | 605 KiB |

The review page transferred 1,860 extra bytes in this build. Character grouping reuses the existing folder, item, caption and archive fields, with no change to query count or payload shape. The two-column view uses the existing responsive thumbnails.

An isolated review fixture covered owner and viewer layouts, current and discarded sheets, style filters, links to retired folders, switching subjects, and viewports between 375 and 1,290 CSS pixels. No review data is included in the repository.
