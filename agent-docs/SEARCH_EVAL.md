# Gallery decision models

For current thresholds and routing, see [the Decision 2 migration](#decision-2-migration-16-december-2026).
The original search evaluation below describes the November settings.

## Agent search on 12 November 2026

The agents' `search_gallery` returned the 24 nearest pieces whether 4 or 400
pieces answered the request. Embeddings rank by likeness and never say no.
Since 12 Nov it checks each candidate with a decision model
(`semanticSearch:searchAssetsVerified`, `convex/searchVerify.ts`) and returns
only pieces that answer the whole request.

The labels, contact sheets and scripts hold private asset ids and live outside
this public repo: `~/AI-video-work/laniameda/search-eval-2026-11-12/`.

## Method
- 44 agent-style searches (single subjects, names, styles, multi-part
  requests, exclusions). For each, the live search's top 24 and top 100 and
  the raw lane hits were collected on 12 Nov.
- Graders: one Claude subagent per search read numbered contact sheets plus
  what the gallery wrote about each piece, and labelled every piece 2 (right:
  every part of the request), 1 (partial: main subject there, a detail missing
  or doubtful) or 0 (wrong). Told to be strict.
- Two sets: 17 searches for tuning, 12 held out. The held-out searches' required
  parts and the threshold were fixed before any of their results were seen.
- Grader agreement: a second, independent grader relabelled 8 searches.
  Right-vs-not agreement 92.8%; of one grader's "right" pieces the other agreed
  on 84% and 91%. That is the ceiling for any single-judge precision figure.

## What the check asks
One yes/no for the whole request and one per required part (`mustShow`), each
with a description of what counts as no. Naming "small, far off or only in the
background" as a no moved right results on the tuning set from 79% to 88%.
match = whole x weakest part; >= 0.7 is a match, whole >= 0.5 otherwise is
"near". Wording and thresholds: `lib/search-relevance.ts`.

## Results
Precision = share of returned pieces (at most 24) the grader labelled right.
None wrong = share labelled right or partial. Recall = right pieces returned /
right pieces available (up to 24).

| Set | Method | Right | None wrong | Recall | Returned per search |
|---|---|---|---|---|---|
| Tuning, 17 | today's search, top 24 | 59.8% | 92.2% | 81.6% | 24 |
| Tuning, 17 | Gemini, whole request >= 0.8 | 74.9% | 99.7% | 90.0% | 21.1 |
| Tuning, 17 | Jev, whole x parts >= 0.7, plain wording | 82.7% | 99.7% | 82.9% | 17.6 |
| Tuning, 17 | Jev, whole x parts >= 0.7, shipped wording | 87.5% | 100% | 84.3% | 16.9 |
| **Held out, 12** | **today's search, top 24** | **58.0%** | **89.9%** | — | **24** |
| **Held out, 12** | **shipped check (Jev), >= 0.7** | **91.0%** | **100%** | **80.4%** | **16.6** |
| Held out, 12 | same, >= 0.8 | 95.3% | 100% | 72.0% | 14.2 |

On the held-out set the pieces between the match and near thresholds held 51
more right pieces among 126 (121 at least partial); `includeNear` returns them.
The held-out pools were today's first 60 results only; the live search reads
up to 240 candidates, so recall there is a lower bound.

Weakest held-out searches: "minimalist poster with big typography" (5 of 22
right pieces kept: the check reads "big type" more strictly than the grader),
"city street at night with no cars" (12 of 24 kept, all 12 right), "airship in
the sky" (8 of 18 kept).

## Live check after the push (12 Nov 2026, Jev answering)
Seven held-out searches through `semanticSearch:searchAssetsVerified` on the
live gallery. Of the matches graders had already labelled, 78 of 94 right
(83%) and none wrong. A first search took 13–17 s through the agents' tool
for one wave of 96 (Jev re-encodes pictures one core at a time: 96 in one
action took 8–10 s, 20 took 2 s), so a wave is now split across actions of
16 that run side by side; the same search again 3 s. Without `mustShow`,
"silhouette against a sunset" got 16 of 22 right (with parts offline: 16 of
19): agents should always pass the parts.

## Not measured
- Gemini Decision with required parts and the shipped wording: its prepaid
  credit ran out during the first run. The shipped order is Gemini first,
  then Jev; Gemini's per-part answers are unvalidated until rerun.
- Searches without `mustShow` (whole-request question only) on the held-out set.
- Video judged as video (the check sees a video's poster).

## Costs
Jev: ~3,500 input tokens a piece with three questions, about $0.00015 a piece,
~1 s for 30 at once. A first verified search of 24 reads 60–240 candidates,
so about $0.01–0.04; repeats answer from `pictureJudgments`. This evaluation
spent about $0.35 on Jev and used up the remaining Gemini prepaid credit
(~4.8M tokens, ~$0.50 at the list price).

## Decision 2 migration, 16 December 2026

Replayed the 29 previously graded searches on both Gemini versions. Each
request used a gallery thumbnail, the saved evaluation text, the original
required parts and the current whole + per-part questions. Ranked the matches
as in the app, by rounded tenths then original order, up to 24 per search.
The comparison includes 1,596 paired candidate judgments with usable inputs
and answers on both versions. It measures the check on a frozen pool, not
new retrieval, video motion, or the owner's taste.

| Model and product threshold | Exact | Partial | Wrong | Precision | Recall |
|---|---:|---:|---:|---:|---:|
| Decision 1 at 0.70 | 454 | 72 | 1 | 86.1% | 86.6% |
| Decision 2 at 0.70 | 418 | 46 | 0 | 90.1% | 79.8% |
| Decision 2 at 0.60 | 459 | 71 | 1 | 86.4% | 87.6% |

Precision here pools all returned candidates. Recall divides the exact hits
by the available exact hits capped at 24 per search (524). Scores use older
independent model labels. The threshold was selected on these data and the
small aggregate difference needs a fresh sample before claiming a general win.
The 12 original holdout searches went from 189/217 exact to 192/212. On the
other 17 queries, 265/310 became 267/319. This trade-off keeps useful matches
on multi-condition requests. Leave single-question and Jev checks at 0.70.
Use the threshold of the model that scored each piece, including cache hits.

For tagging, 168 of 173 previously labelled images were still available for
paired checks. Across the 11 current questions, counting only labelled
answers, Decision 1 agreed on 1,625/1,681 and Decision 2 on 1,635/1,681.
These are answers, not applied tags. Keep the existing tag rules and avoid a
bulk backfill. Video posters do not establish anything about motion.

[Google's migration notes](https://aistudio.google.com/docs/decisions-api#calibration-migration)
explain the expanded probability range and why the question batch matters.

## Shelf filing check, 16 December 2026

Compared Jev and Decision 2 on the same gallery previews and groups of
questions in three related worlds. Both used the November shelf descriptions.
Jev received its JPEG input and Decision 2 read the preview URL. The labels
were existing shelf memberships. They do not prove personal taste or rule out
other valid placements. Nothing was filed during these trials.

On 200 matched examples, 125 had one recorded place. At 0.80, Jev matched
62 of 67 proposed locations and Decision 2 matched 36 of 38. Lowering the
Decision 2 place cutoff to 0.60 gave 66 of 71. For the romance question at
0.80, the respective positive matches were 20/23 and 24/25.

Held those cutoffs fixed on 258 other generated frames from the earlier
snapshot. Excluded prior frames and identifiable generation siblings. Two
Gemini inputs returned HTTP 400, leaving 256 pairs. Of these, 192 had
a single recorded location. The mood comparison covers 202 labelled
questions including 67 recorded positives.

| Route | Location matches / proposed | Mismatches | Romance matches / proposed |
|---|---:|---:|---:|
| Jev at 0.80 | 82 / 93 | 11 | 39 / 46 |
| Decision 2 at 0.80 | 49 / 53 | 4 | 44 / 46 |
| Decision 2 at 0.60 for locations, 0.80 for romance | 90 / 105 | 15 | 44 / 46 |

Keep Jev for automatic placement. The tuned location cutoff gains eight
matches at the cost of four more mismatches. Decision 2 is worth testing for
romance suggestions on other worlds before changing automatic filing.
The [TypeSafe model guide](https://docs.typesafe.ai/models) describes model
aliases. The [image guide](https://docs.typesafe.ai/images) documents the
image input used by the Jev path.
