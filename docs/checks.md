# Checks

Every issue geocheck reports has a stable id, used in JSON reports, baseline
comparisons and the dashboard. Rules with a `:<bot>` suffix fire once per
crawler.

- **Severity** describes the finding: `high`, `medium`, `low` or `info`.
  `--fail-on` and `--fail-on-new` read it.
- **Scope** `site` means the rule fires once for the whole site; `page`
  means it fires per page, and its score cost grows with the share of pages
  affected.
- **Cost** is separate from severity. In the legacy overall score, `info`
  costs nothing. The SEO and GEO scores have their own per-rule weights, so
  an `info` content heuristic can still cost GEO points, while training and
  user-fetch restrictions cost nothing anywhere. Every weight is in
  [scores.md](scores.md).

## Crawl & index

| Id | Severity | Scope | What and why |
|---|---|---|---|
| `home-status` | high | site | The home page does not answer 200. Not reported when bot protection answered instead (see `bot-protection`). |
| `bot-protection` | info | site | A bot manager or WAF (DataDome, Cloudflare, Akamai, AWS WAF, HUMAN, Imperva, Sucuri, Kasada, Vercel) or a rate limit answered with a challenge instead of the page. Vendor headers only count on block statuses (401, 403, 405, 429, AWS WAF 202); a 503 needs the challenge page itself, so a real outage behind a WAF stays `home-status`. Pages behind it are marked `blocked` and not measured; `http-not-https` and `sitemap-url-error` are not concluded from those answers, and categories with no page read get no score instead of 100. A challenge can also answer 200 (`cf-mitigated: challenge`): it is detected at any status on the home page, audited pages, the alternate host, robots.txt (rules unknown, reported as `robots-unavailable` info), llms.txt, sitemap files and URLs, and canonical targets (unverified). Wall answers are never a pass in the dashboard nor a confirmed fix in comparisons. Pillars that only walled answers could have measured are left out of the scores. What could still be read (robots.txt rules, sitemap URLs, llms.txt) stays in a partial report, and a SEO or GEO score with no measured pillar is `null` ("not measured"). When the wall answers the home page and no page, robots.txt rule or sitemap URL could be read, the audit stops with `BlockedError` (a kind of `UnreachableError`, exit code 2) instead of printing a score. No score cost: whether real search and AI crawlers get through cannot be seen from outside. |
| `http-not-https` | high | site | `http://` never reaches `https://`: browsers warn, engines may index the insecure copy. |
| `redirect-chain` | low | site | More than two hops from `http://`. Each hop costs time and crawl budget. |
| `duplicate-host` | medium | site | `www` and the apex both answer 200 without redirecting: two copies of the same site compete. Skipped on localhost. |
| `robots-missing` | medium | site | No robots.txt. Not fatal, but it is where the sitemap and crawler rules are declared. Only reported for 404/410 (or an HTML fallback). Unreadable responses are separate. |
| `robots-unavailable` | medium / info | site | Rules could not be read: server errors, rate limits, and other unavailable responses are medium; no network response is info. Bot verdicts remain unknown. |
| `page-bot-blocked:<bot>` | high | page | A specific audited URL is disallowed for a search crawler, including wildcard rules and Allow exceptions. Whole-site blocks are reported once instead. |
| `user-fetch-restricted:<bot>` | info | site | User-triggered fetcher is disallowed. Kept separate from search eligibility, with no score cost. |
| `robots-no-sitemap` | low | site | robots.txt has no `Sitemap:` line. |
| `search-bot-blocked` | high | site | Googlebot or Bingbot is blocked from crawling the whole site. URLs may still be indexed without their content. |
| `sitemap-missing` | medium | site | No readable sitemap at the robots.txt location or the usual paths. An unavailable response leaves this unmeasured when no candidate could be verified. |
| `sitemap-foreign-urls` | high | site | Sitemap URLs on another host or protocol, usually a leftover from a migration. |
| `sitemap-url-redirect` | medium | site | Sitemap URLs that redirect. List the final URL. |
| `sitemap-url-error` | high | site | Sitemap URLs that answer 4xx/5xx or nothing. |
| `page-noindex` | info | page | An audited page outside the sitemap has noindex or none, via meta or X-Robots-Tag. Verify the exclusion is intentional. |
| `noindex-in-sitemap` | high | page | The page asks not to be indexed but the sitemap asks for it. |

## On-page

| Id | Severity | Scope | What and why |
|---|---|---|---|
| `title-missing` | high | page | No `<title>`. |
| `title-long` / `title-short` | low | page | Over 65 or under 15 characters. |
| `title-duplicate` | medium | site | The same title on several pages. |
| `description-missing` | medium | page | No meta description: engines write their own snippet. |
| `description-length` | low | page | Outside 70-170 characters. |
| `description-duplicate` | medium | site | The same description on several pages. |
| `canonical-missing` | medium | page | No canonical link. |
| `canonical-foreign` | high | page | Canonical points to another origin: the page asks to be ignored in favour of another site. |
| `canonical-target-error` | high | page | Same-origin canonical target was fetched and did not answer 200. |
| `canonical-target-noindex` | high | page | A canonical pointing to another same-origin URL selects a target with noindex, via meta or X-Robots-Tag. An intentionally excluded page with its own self canonical is not flagged. |
| `canonical-target-redirect` | medium | page | Same-origin canonical target redirects: use its final URL. |
| `canonical-target-unverified` | info | page | Canonical target could not be fetched. This is not proof the target is broken. |
| `canonical-invalid` | high | page | Canonical is not a valid HTTP(S) URL. |
| `viewport-missing` | high | page | No meta viewport. Check the layout on a phone before calling it broken. |
| `lang-missing` | low | page | No `lang` on `<html>`. |
| `og-image-missing` / `og-image-relative` | low | page | Shared links get no preview, or a broken one. |
| `h1-missing` / `h1-multiple` | medium / low | page | No H1, or several. |
| `heading-skip` | low | page | A heading opens a subsection more than one level deeper than the preceding heading, for example H2 to H4. |
| `img-alt-missing` | medium | page | Images without an `alt` attribute (an empty `alt=""` counts as present: it is right for decoration). |
| `thin-content` | medium | page | Under 150 words of content outside nav, header and footer on indexable pages. Skipped on noindex pages. Can be fine on a gallery: judge it. |
| `jsonld-invalid` | high | page | A JSON-LD block that does not parse: engines ignore all of it. |
| `html-heavy` | low | page | HTML document over 500 KB. |
| `pagespeed-poor` / `pagespeed-average` | high / medium | site | PageSpeed mobile performance under 50 / under 80. Only with `--pagespeed`. |
| `self-rating` | info | site | `aggregateRating` or `review` on the business itself: Google does not show self-serving stars. |

## AI readiness

| Id | Severity | Scope | What and why |
|---|---|---|---|
| `ai-bot-blocked:<bot>` | high | site | An AI **search** crawler (OAI-SearchBot, PerplexityBot, Claude-SearchBot) is blocked: that engine cannot fetch the page under the declared rules. |
| `ai-training-blocked:<bot>` | info | site | An AI training crawler is blocked site-wide. This is a declared preference with no score cost. |
| `js-rendered-content` | high | page | Under 60 words in the served HTML and 5+ scripts on an indexable page: the content is drawn by JavaScript, which AI crawlers generally do not run. Skipped on noindex pages; falls back to the chrome-stripped body when `<main>` is a near-empty shell. |
| `nosnippet` | medium | page | A generic or Googlebot robots directive sets `nosnippet` or `max-snippet:0`, or supported `data-nosnippet` elements cover at least half the measured content words. Google applies preview controls to its AI features. |
| `jsonld-missing-home` | medium | site | No JSON-LD on the home page: the business is not described as an entity (name, address, phone, same-as profiles). |
| `entity-split` | medium | site | Business-type JSON-LD with different `@id`s across pages: one business looks like several. |
| `same-as-missing` | low | site | Business or organization JSON-LD was found without HTTP(S) profile links in `sameAs`. |
| `no-question-headings` | info | site | No heading phrased as a question. |
| `no-answer-blocks` | info | site | No 40-60 word first paragraph after an H2/H3, the length that can be quoted as a standalone answer. |
| `no-structured-content` | info | page | No lists or tables detected in a non-home, non-listing content page with at least 150 content words or article-like markup. Evaluate whether this format helps the reader. |
| `no-dates` | low | site | No `datePublished`, `dateModified` or `<time datetime>` dates on any measured content or article page (home, listing, product and noindex pages are excluded; not reported when none are in the sample). |
| `no-author` | low | page | An article-like page (excluding home pages and listing or archive pages) has no recognized structured author, author meta tag, author link or byline. |
| `citation-url-invalid` | info | page | A quotation declares a `cite` attribute that does not resolve to an HTTP(S) URL. The audit checks the address syntax without fetching the source. |
| `llms-txt-missing` | low | site | No `/llms.txt` (404, 410 or an HTML fallback). A weak signal: no major engine has confirmed using it. An unavailable response leaves this unmeasured. |

## Local

| Id | Severity | Scope | What and why |
|---|---|---|---|
| `phone-mismatch` | medium | site | The JSON-LD phone differs from the clickable ones. Numbers are compared as lines: digits of any script are read, a label, an extension (`ext. 12`, `x12`) and `tel:` URI parameters (`;ext=`) are left out, a local number keeps its `;phone-context=`, a vanity ending in capitals (`1-800-FLOWERS`) is read on the keypad, `00` counts as `+`, and `(0)` right after the calling code (`+44 (0)20`) is dropped where the country does not dial it from abroad. Any other `0` is a digit: `+44 020 ...` is not `+44 20 ...`. A national number written without a country code matches its international form on the site (`020 7946 0000` and `+44 20 7946 0000`). `--phone-prefix` also turns national numbers into international ones in the report. |
| `no-click-to-call` | medium | site | No `tel:` or WhatsApp link on the audited pages. Applies only to sites detected as a local business via JSON-LD (`site.nap.localBusiness`): a schema.org LocalBusiness type or subtype, or an organization with a postal `address` plus `telephone` or opening hours. A web shop (`OnlineStore`, `OnlineBusiness`) counts only with that address, even when it also names a store subtype. |

## Interpretation and sources

The audit follows internal links even with a sitemap, within `--max-pages`.
Sitemap membership is recorded per page. Canonical targets are fetched once
per unique same-origin HTTP(S) URL; foreign targets are flagged without
fetching them. An audit is a sample when the page or sitemap-check limit is
reached (see [cli.md](cli.md#which-pages-are-sampled)).

- [Google robots.txt specification](https://developers.google.com/crawling/docs/robots-txt/robots-txt-spec)
- [RFC 9309](https://www.rfc-editor.org/rfc/rfc9309.html)
- [OpenAI crawler purposes](https://developers.openai.com/api/docs/bots)
- [Anthropic crawler purposes](https://privacy.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler)

Crawler access, content heuristics and llms.txt presence do not prove
citation by an answer engine. [Google's AI features guidance](https://developers.google.com/search/docs/appearance/ai-features)
requires no special AI file or dedicated schema. To measure citations, use
`geocheck visibility` ([visibility.md](visibility.md)).
