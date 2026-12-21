# Checks

Every rule geocheck applies, with its severity and the reason it exists. Rule
ids are stable: JSON reports, comparisons and the dashboard use them.

**Severity** describes the finding. `--fail-on` and `--fail-on-new` read it.

| Severity | Read it as |
|---|---|
| **high** | Something is broken or blocked. Fix it first |
| **medium** | A real weakness on the pages it names |
| **low** | Polish |
| **info** | Worth knowing. Often a legitimate choice |

**Scope** says how often a rule fires: `site` once for the whole site, `page`
once for every page affected.

**Cost** is separate from severity, because the same finding can matter for
Google and not for AI engines. [Scores](scores.md#what-each-rule-costs) has
every weight.

An id that ends in `:<bot>` fires once per crawler, for example
`ai-bot-blocked:PerplexityBot`.

## Crawl & index

| Id | Severity | Scope | What and why |
|---|---|---|---|
| `home-status` | high | site | The home page does not answer 200. Not reported when bot protection answered instead (see `bot-protection`). |
| `bot-protection` | info | site | A firewall, bot manager or rate limit answered instead of the page. Nothing behind it is judged. See [Bot protection](#bot-protection). |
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
| `hreflang-canonical-conflict` | high | page | The page is listed as one language version, but its canonical selects another: it asks to be dropped in favour of a translation. |
| `hreflang-invalid-code` | medium | page | A value Google does not support: not an ISO 639-1 language, a region that is not an ISO 3166-1 alpha-2 country (`en-UK`, `es-419`), an underscore. |
| `hreflang-invalid-url` | medium | page | The link is empty, relative or not HTTP(S). Google asks for full URLs. |
| `hreflang-conflict` | medium | page | One hreflang value points to several URLs. |
| `hreflang-self-missing` | medium | page | The annotations do not include the page itself, or its canonical address. |
| `hreflang-no-return` | medium | page | A language version that was read does not link back, so Google may ignore the pair. |
| `hreflang-target-error` | medium | page | A language version answers something other than 200. |
| `hreflang-target-noindex` | medium | page | A language version has noindex. |
| `hreflang-target-redirect` | low | page | A language version redirects. `x-default` may: Google suggests it for home pages that redirect by language. |
| `hreflang-lang-mismatch` | low | page | The page's own hreflang value and its `<html lang>` name different languages. |
| `hreflang-missing` | low | site | Audited pages declare two or more languages in `<html lang>` and none has hreflang. Fine if they are not translations of each other. |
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
| `js-rendered-content` | high | page | Under 60 words in the served HTML and 5+ scripts on an indexable page: the text is probably drawn by JavaScript, which AI crawlers generally do not run. A short, visual page can trigger it too: read the HTML source before acting. Skipped on noindex pages. |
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

## Language versions

`hreflang` annotations are read from the page `<head>`, the HTTP `Link` header
and the sitemap, which Google treats as equivalent. Pages with noindex are
skipped.

Return links need the other page too. geocheck uses the pages it already
audited and fetches up to 30 more language versions on the same origin, leaving
out those robots.txt disallows for Googlebot. Versions on another domain, over
the limit, or that do not answer are not measured: they never produce a finding.
On a dev server, links to the public site are checked on the local copy.

`hreflang-missing` is reported only when every sitemap found could be read,
because the annotations may be there.

## Bot protection

Some sites answer automated visitors with a challenge page from DataDome,
Cloudflare, Akamai, AWS WAF, HUMAN, Imperva, Sucuri, Kasada, Vercel or a rate
limiter. geocheck reports this once, as `bot-protection`, and draws no
conclusion from those answers:

- Pages behind the wall are marked `blocked` and count as not measured. They
  never produce `http-not-https` or `sitemap-url-error`.
- A wall in place of robots.txt, llms.txt, a sitemap, the alternate host or a
  canonical target leaves that measurement unknown.
- Categories and pillars that only those pages could have measured get no
  score. They are not counted as 100, and a wall is never a passed check or a
  confirmed fix.
- Whatever could still be read, such as robots.txt, gives a partial report.
  When nothing could be read, the audit stops with exit code `2`
  (`BlockedError` in the library).

A challenge is recognized at any HTTP status, 200 included. A `503` counts as
a wall only when the challenge page itself is there, so a real outage is still
reported as `home-status`.

This costs no points: from the outside, nobody can tell whether the real search
and AI crawlers get through. [Server logs](logs-and-analytics.md#server-logs)
can.

## How to interpret the results

- An audit is a sample when `--max-pages` or `--max-check` is reached. See
  [which pages are sampled](cli.md#which-pages-are-sampled).
- Canonical targets on the same origin are fetched once each. Canonicals that
  point to another origin are flagged without fetching them.
- Open crawlers, quotable paragraphs and an `llms.txt` file do not prove that an
  answer engine will cite you. Google says its AI features
  [need no special file or markup](https://developers.google.com/search/docs/appearance/ai-features).
  To find out whether you are cited, [measure it](visibility.md).

## Sources

- [Google: localized versions of your pages](https://developers.google.com/search/docs/specialty/international/localized-versions)
- [Google: robots.txt specification](https://developers.google.com/crawling/docs/robots-txt/robots-txt-spec)
- [RFC 9309: Robots Exclusion Protocol](https://www.rfc-editor.org/rfc/rfc9309.html)
- [OpenAI: crawlers and their purposes](https://developers.openai.com/api/docs/bots)
- [Anthropic: crawlers and how to block them](https://privacy.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler)
