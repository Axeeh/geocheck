# Scores

geocheck turns findings into numbers so you can compare a site with itself over
time and decide what to fix first. The scores are not ranking factors: nobody
outside Google or OpenAI knows how their systems weigh a page.

One audit gives three scores:

| Score | Answers | Used by |
|---|---|---|
| **SEO** | Can search engines find, index and understand the site? | The terminal, the dashboard, `result.scores.seo` |
| **GEO** | Can AI answer engines read the site, recognize who is behind it and quote it? | The terminal, the dashboard, `result.scores.geo` |
| **Overall** | An older combined score, kept so thresholds and baselines stay comparable | `--min-score`, the GitHub Action's `min-score`, baseline differences, `result.score` |

## How SEO and GEO are computed

Each score is made of pillars. Every pillar starts at 100 and loses points for
the findings assigned to it. The score is the weighted mean of its pillars.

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

90 and above is *excellent*, 75 *good*, 50 *fair*, and below 50 *poor*.

The exact formula:

```
scale   = 1 for a site rule
          0.5 + 1.5 x (affected pages / audited pages) for a page rule
penalty = rule weight x scale            (rounded to a quarter point)
pillar  = max(0, round(100 - sum of its penalties))
score   = round(sum of pillar x weight / sum of measured weights)
```

So a page rule that affects one page in ten costs 0.65 times its weight, and one
that affects every page costs twice its weight.

**Example.** On a 10-page audit, one page has no `<title>` (weight 20) and the
site has no sitemap (weight 10). On-page loses 20 x 0.65 = 13 and ends at 87.
Crawl & index loses 10 and ends at 90. With the other pillars at 100, SEO is
0.35 x 90 + 0.30 x 87 + 0.25 x 100 + 0.10 x 100 = 92.6, shown as 93.

### When something was not measured

A pillar that could not be measured, or does not apply, is left out, and the
other weights are scaled up to 100%. It carries `measured: false`.

- With no page read, the pillars that depend on pages are out: On-page,
  Technical and Local for SEO; Identity, Content and Attribution for GEO.
- Local is out for a site that does not declare a local business.
- When [bot protection](checks.md#bot-protection) also hid the home page and
  robots.txt, Access is out, and so is Crawl unless sitemap URLs were read.
- Optional signals is out when llms.txt could not be read, or when it would be
  the only GEO pillar left.

A score with no measured pillar is `null` and shown as "not measured", never as
0.

## What each rule costs

The weights used in the formula. A rule can count in SEO, in GEO, in both or in
neither. [Checks](checks.md) explains what each rule means.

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
| `hreflang-canonical-conflict` | Crawl 16 | |
| `hreflang-invalid-code`, `hreflang-invalid-url`, `hreflang-conflict` | On-page 6 | |
| `hreflang-no-return`, `hreflang-target-error`, `hreflang-target-noindex` | On-page 6 | |
| `hreflang-self-missing` | On-page 5 | |
| `hreflang-target-redirect`, `hreflang-lang-mismatch`, `hreflang-missing` | On-page 3 | |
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

These rules never cost points: `bot-protection`, `user-fetch-restricted`,
`ai-training-blocked`, `page-noindex`, `canonical-target-unverified` and
`self-rating`.

The source of truth is `RULE_IMPACT` in
[`src/dual-score.ts`](../src/dual-score.ts).

### Simulating a fix

Every finding in the dashboard carries its `impact`: the pillar, the penalty and
the points it would give back. Tick findings as fixed and the browser applies the
same formula, so the simulated score is what the next audit would give if nothing
else changed. From code, `computeDualScore(result)` returns the same breakdown.

## Overall score

The first score geocheck had. Four categories start at 100 and lose points by
severity, with the same scale for page rules:

| Severity | `high` | `medium` | `low` | `info` |
|---|---|---|---|---|
| Points lost | 20 | 8 | 3 | 0 |

| Category | Crawl & index | On-page | AI readiness | Local |
|---|---|---|---|---|
| Weight | 30% | 25% | 30% | 15% |

A category that was not measured is `null` and left out of the mean. On-page and
Local need at least one page, and Local also needs a site that declares a local
business. AI readiness is out when no page was read and neither robots.txt nor
llms.txt could be. Behind bot protection, llms.txt alone is not enough.

Some rules added after version 0.1.0 do not count here, so that existing
`--min-score` thresholds keep their meaning: `nosnippet`, `same-as-missing`,
`no-dates`, `no-author`, `heading-skip` and every `hreflang-` rule. They do count in SEO and GEO.
