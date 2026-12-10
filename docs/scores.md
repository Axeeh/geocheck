# Scores

An audit produces three scores from the same findings:

| Score | Where you see it | What reads it |
|---|---|---|
| **SEO** | `result.scores.seo`, the `SEO` value in the terminal, the dashboard | People. No CLI threshold reads it yet |
| **GEO** | `result.scores.geo`, the `GEO` value in the terminal, the dashboard | People. No CLI threshold reads it yet |
| **Overall** (legacy) | `result.score`, the `Score` line and category bars in the terminal | `--min-score`, the GitHub Action's `min-score`, `--baseline` score deltas |

None of them is a ranking factor. Nobody outside Google or OpenAI knows how
their systems weigh a site, and geocheck does not pretend to. The scores are
for comparing a site with itself over time and for deciding what to fix
first.

## Page-scoped rules

A rule with scope `site` costs its weight once. A rule with scope `page`
costs more the more pages it affects:

```
scale = 0.5 + 1.5 x (affected pages / audited pages)
```

One page out of ten costs 0.65 times the weight; every audited page costs
twice the weight. All three scores use this scale.

## SEO and GEO

Each score is a weighted mean of pillars. A pillar starts at 100 and loses
the penalty of every open finding assigned to it:

```
penalty = rule weight x scale            (rounded to a quarter point)
pillar  = max(0, round(100 - sum of penalties in the pillar))
score   = round(sum of pillar x weight / sum of measured weights)
```

| SEO pillar | Weight | Asks |
|---|---|---|
| Crawl & index | 35% | Can search engines find and read the pages you want in search? |
| On-page | 30% | How clearly does each page describe its topic? |
| Technical | 25% | Are the pages secure, lightweight and ready for phones? |
| Local | 10% | Are contact details consistent and easy to use? |

| GEO pillar | Weight | Asks |
|---|---|---|
| Access | 35% | Can answer engines fetch and read the content? |
| Identity | 25% | Does the site describe its organization and contact details consistently? |
| Content | 25% | Can readers find clear, self-contained answers? |
| Attribution | 12% | Can readers identify authors, content dates and declared sources? |
| Optional signals | 3% | Does the site provide an optional llms.txt? |

Bands: 90 and above is *excellent*, 75 *good*, 50 *fair*, below 50 *poor*.

### Pillars that were not measured

A pillar is left out, with `measured: false`, when nothing could measure it
or it does not apply. The other weights are rescaled to add up to 100%.

- With no page read, the page-based pillars are out: On-page, Technical and
  Local for SEO; Identity, Content and Attribution for GEO.
- Local is out on a site that does not declare a local business.
- When bot protection also hid the home page and robots.txt, Crawl (unless
  sitemap URLs were read) and Access are out too.
- Optional signals are out when llms.txt could not be read, and also when
  they would be the only GEO pillar left: llms.txt alone is not a GEO score.

When no pillar of a score was measured, its value is `null` and it is shown
as "not measured", never as 0.

### Rule weights

A finding can cost points in SEO, in GEO, in both or in neither. Severity
describes the finding; these weights decide its cost.

| Rule | SEO | GEO |
|---|---|---|
| `home-status` | Crawl 65 | Access 65 |
| `http-not-https` | Technical 18 | |
| `redirect-chain` | Technical 5 | |
| `duplicate-host` | Crawl 12 | |
| `robots-missing` | Crawl 4 | |
| `robots-unavailable` (medium only) | Crawl 8 | Access 8 |
| `page-bot-blocked:<search crawler>` (Googlebot, Bingbot) | Crawl 24 | Access 14 |
| `page-bot-blocked:<AI crawler>` | | Access 20 |
| `robots-no-sitemap` | Crawl 3 | |
| `search-bot-blocked` | Crawl 30 | Access 20 |
| `sitemap-missing` | Crawl 10 | |
| `sitemap-foreign-urls` | Crawl 14 | |
| `sitemap-url-redirect` | Crawl 8 | |
| `sitemap-url-error` | Crawl 14 | |
| `noindex-in-sitemap` | Crawl 24 | Access 12 |
| `title-missing` | On-page 20 | |
| `title-long`, `title-short` | On-page 3 | |
| `title-duplicate` | On-page 9 | |
| `description-missing` | On-page 10 | |
| `description-length` | On-page 3 | |
| `description-duplicate` | On-page 6 | |
| `canonical-missing` | On-page 9 | |
| `canonical-foreign` | Crawl 25 | |
| `canonical-target-error`, `canonical-target-noindex`, `canonical-invalid` | Crawl 20 | |
| `canonical-target-redirect` | Crawl 8 | |
| `viewport-missing` | Technical 23 | |
| `lang-missing` | On-page 3 | |
| `og-image-missing`, `og-image-relative` | On-page 2 | |
| `h1-missing` | On-page 10 | |
| `h1-multiple` | On-page 3 | |
| `heading-skip` | On-page 4 | |
| `img-alt-missing` | On-page 8 | |
| `thin-content` | On-page 8 | Content 16 |
| `jsonld-invalid` | On-page 8 | Identity 16 |
| `html-heavy` | Technical 7 | |
| `pagespeed-poor` | Technical 26 | |
| `pagespeed-average` | Technical 12 | |
| `ai-bot-blocked:<bot>` | | Access 25 |
| `js-rendered-content` | Technical 12 | Access 30 |
| `nosnippet` | | Access 22 |
| `jsonld-missing-home` | | Identity 22 |
| `entity-split` | | Identity 16 |
| `same-as-missing` | | Identity 8 |
| `no-question-headings` | | Content 8 |
| `no-answer-blocks` | | Content 15 |
| `no-structured-content` | | Content 7 |
| `no-dates` | | Attribution 12 |
| `no-author` | | Attribution 16 |
| `citation-url-invalid` | | Attribution 7 |
| `llms-txt-missing` | | Optional signals 10 |
| `phone-mismatch` | Local 20 | Identity 12 |
| `no-click-to-call` | Local 20 | |

No cost: `bot-protection` (the wall answered, not the site),
`user-fetch-restricted`, `ai-training-blocked`, `page-noindex`,
`canonical-target-unverified`, `self-rating`.

The source of truth is `RULE_IMPACT` in `src/dual-score.ts`.

### Simulating fixes

Every finding in a dashboard report carries its `impact`: the pillar, the
penalty and the points it would give back. When you tick findings as fixed,
the dashboard recomputes the scores in the browser with the same formula, so
the simulated score is what the next audit would give if nothing else
changed. `computeDualScore(result)` returns the same breakdown from code
(see [library.md](library.md)).

## Overall score (legacy)

The first score geocheck had, kept so CLI thresholds and old baselines stay
comparable.

Four categories (Crawl & index, On-page, AI readiness, Local) start at 100
and lose points for every rule that fired, by severity:

| Severity | high | medium | low | info |
|---|---|---|---|---|
| Points | 20 | 8 | 3 | 0 |

Page-scoped rules use the scale above. The overall score is a weighted mean
of the measured categories: crawl 30%, on-page 25%, AI readiness 30%,
local 15%. With no page read, on-page and local are `null`; local is also
`null` on a site that does not declare a local business. AI readiness is
`null` when no page was read and neither robots.txt nor llms.txt could be
read (behind bot protection, llms.txt alone is not enough).

Five rules added after 0.1.0 are left out of this score so that existing
`--min-score` thresholds keep their meaning: `nosnippet`, `same-as-missing`,
`no-dates`, `no-author` and `heading-skip`. They still count in SEO and GEO.
