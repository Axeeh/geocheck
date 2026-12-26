# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- `geocheck logs --verify-ips` checks the address behind each AI crawler's
  user agent against the IP ranges its operator publishes, and counts requests
  as verified, outside the published ranges, or not verified. A crawler whose
  operator publishes no list, or whose list cannot be read, is always "not
  verified". Only the lists are downloaded: nothing from the log is sent. Also
  in the library as `loadIpRanges`.
- Language version checks. `hreflang` links are read from the page, the HTTP
  `Link` header and the sitemap, and eleven new rules cover unsupported codes
  (`en-UK`), incomplete or conflicting URLs, missing self and return links,
  versions that fail, redirect or have noindex, canonicals that point to
  another language, a wrong `<html lang>`, and multi-language sites without
  hreflang. They count in the SEO score, not in the overall score that
  `--min-score` reads. `hreflang-canonical-conflict` is `high`, so it can fail
  the default `--fail-on high`, and `--fail-on-new` can report the new rules the
  first time it compares with an older baseline.

## [0.4.1] - 2026-12-21

### Changed

- Documentation rewritten. New pages: `docs/getting-started.md`, from the first
  audit to the first AI visibility measurement, and
  `docs/logs-and-analytics.md`, for `geocheck logs` and `geocheck ga4`.

### Fixed

- `phone-mismatch` reported one number as two when it was written in its
  national and international forms, such as `020 7946 0000` in a link and
  `+44 20 7946 0000` in the JSON-LD. A national number now matches its
  international form even without `--phone-prefix`.
- `--phone-prefix` kept the national trunk prefix: with `+44`,
  `020 7946 0000` became `+44020...`. It is now dropped by the country's rule
  (`0` in most countries, `1` for `+1`, `8` for `+7`, `06` for `+36`, with
  length checks), and kept where the leading `0` is part of the number (Italy,
  San Marino, Vatican City, Cote d'Ivoire, Benin, Republic of the Congo).
- Phone numbers were misread when written as `+44 (0)20 ...`, with a label,
  an extension or `;ext=`, as vanity numbers (`1-800-FLOWERS`), or with
  non-Latin digits (Arabic-Indic, Persian, Devanagari, fullwidth). A local
  `tel:` number keeps its `;phone-context=`, so lines in different contexts
  stay different.
- Comparing with a baseline no longer counts a `phone-mismatch` as resolved
  when today's matching finds no mismatch in the baseline's own numbers: the
  rule changed, not the site. It is listed as unverified.
- The dashboard's Evidence tab compared phone numbers on its own and could
  disagree with the `phone-mismatch` finding. It follows the finding now.

## [0.4.0] - 2026-12-13

### Added

- `geocheck label` and `geocheck eval`: read the answers of a visibility
  report, say who each one really names, and measure the precision and recall
  of the matching, with every answer where they differ. `eval --config`
  matches the saved answers again with other names and aliases, without
  asking the engines. The labelling and evaluation functions are exported too.
- AI visibility in the dashboard (`geocheck serve`): write the questions in a
  form or load a `visibility.json`, confirm the number of calls, follow the
  answers live, stop and resume. The report shows rates with their intervals,
  who gets named, the most cited sites and every answer, with API engines and
  CLI agents apart. Repeated panels get a trend and a comparison with the
  previous measurement, and JSON reports written by the CLI can be imported.
- `runVisibility` accepts an `AbortSignal` (`signal`) that stops new calls and
  keeps the answers already requested.

### Changed

- Documentation rewritten: the README is now a short overview, with the full
  CLI reference in `docs/cli.md`, scoring in `docs/scores.md` (including the
  per-rule SEO and GEO weights) and the TypeScript API in `docs/library.md`.
  `docs/visibility.md` is reorganized around the workflow.

### Fixed

- Printing the dashboard from the dark theme gave black page margins and
  unreadable notices. Paper always uses the light theme now.
- The dashboard's skip link moved to the start page instead of the content.
- Docs said the SEO and GEO scores scale a page-scoped rule up to its full
  weight. Like the overall score, they scale it from half to twice its
  weight, depending on the share of pages affected.

## [0.3.0] - 2026-12-10

### Added

- `geocheck visibility --dir <path>`: every answer is saved atomically as it
  arrives (`manifest.json` plus one record per slot, under an exclusive
  `.lock`), so an interrupted run resumes where it stopped. `--max-calls <n>`
  caps billable calls, retries and continuations included, and
  `--retry-errors` re-runs failed or uncertain slots.
- Typed prompt panels: `{ id, text, kind: "discovery" | "control" | "brand" }`
  with an optional `panelVersion` and a canonical SHA-256 `panelHash`.
  Discovery prompts that name the brand, an alias or a domain are rejected.
  Plain `string[]` panels still work.
- Brand matching for every script: `language` (BCP-47) for `Intl.Segmenter`
  word boundaries, accent folding only on Latin scripts, grapheme matching
  for spaceless scripts, and internationalized domain names normalized with
  `domainToASCII`. `domains` lists extra brand and competitor domains, and
  `location.timezone` must be a named IANA zone.
- Per-channel visibility summaries and comparisons: `summary.byChannel`,
  `summary.mixedChannels`, `channelSummaries()` (which also derives
  per-channel metrics for pre-0.3.0 reports), channel-scoped comparison
  changes (`scope: "api"` / `"cli"`), and per-channel `comparison.byChannel`
  gained/lost prompts.
- Visibility reports include reproducible 95% question-cluster bootstrap
  intervals for mention, citation and source inclusion rates per engine
  and channel. Text and Markdown show the number of measured questions
  alongside the ranges. JSON exposes them in `questionBootstrap`.
- Typed panels with more than one kind of question get a "By kind of
  question" table (JSON `summary.byKind`) with rates per channel for
  discovery, control and brand questions, so brand questions, which name you
  and measure recall, no longer hide inside the discovery rate.

### Changed

- Visibility calls are no longer retried by default (`retries = 0`), so an
  answer whose billing is uncertain is never paid twice without asking.
- `--baseline` visibility comparisons only compare engine and prompt pairs
  measured in both runs with the same sample weights, and keep API and CLI
  engines apart.
- Mixed API and CLI visibility reports (text and Markdown) no longer show a
  pooled `All engines` row: they render `All API engines` and `All CLI agents`
  separately, with per-channel competitors, most cited sites and low-sample
  notes. `summary.overall` remains in JSON only for compatibility. The
  one-line summary printed with `-o` gives one clause per channel.
- A page-scoped rule now costs `0.5 + 1.5 x share` of its weight (up to twice
  its weight when every audited page has it), in both the legacy score and the
  SEO/GEO scores, so a problem on every page weighs more than one on a single
  page. Scores of existing baselines shift accordingly.

### Fixed

Accuracy fixes from audits of real public sites, where several findings and
scores did not match what the sites actually serve.

- Bot protection (DataDome, Cloudflare, Akamai, AWS WAF, HUMAN, Imperva,
  Sucuri, Kasada, Vercel, rate limits) answering instead of the pages is now
  reported once as `bot-protection` (info, no score cost). It no longer
  produces `home-status`, `http-not-https` or `sitemap-url-error`, pages
  behind it are marked `blocked`, and the crawl stops after three identical
  challenges. Challenges answered with 200 are caught too, and a wall in
  place of robots.txt, llms.txt, a sitemap, the alternate host or a
  canonical target leaves that measurement unknown instead of reporting it
  missing, duplicated or broken. Wall answers are never a dashboard pass or
  a confirmed fix in comparisons, pillars only walls could have measured are
  left out of the scores and reports flag the reduced coverage. Anything
  still readable (robots.txt, sitemap, llms.txt) gives a partial report; an
  audit where the wall answered the home page and no page, robots.txt rule
  or sitemap URL could be read stops with `BlockedError` (exit 2).
- Categories and pillars with nothing measured are no longer scored 100: the
  legacy `score.categories` value is `null` and SEO/GEO pillars carry
  `measured: false`, with weights rescaled over measured pillars. A SEO or
  GEO score with no measured pillar is `null` (band `unmeasured`, history
  entries too), never 0. The text, Markdown, HTML reports and the dashboard
  show "not measured".
- Sampling stays under the requested path, reads the matching nested
  sitemaps first, spreads pages (and `--max-check` status checks) across
  sections and templates instead of taking the first sitemap entries, skips
  query-string variants with the same canonical (`coverage.consolidated`) and
  does not follow links disallowed for Googlebot.
- Content measured outside an empty `<main>` shell, so server-rendered pages
  are no longer reported as `js-rendered-content`; that rule and
  `thin-content` skip `noindex` pages.
- Home pages, locale roots and listing pages (tag, archive, `CollectionPage`,
  `ItemList`, teaser feeds) are no longer "article-like": `no-author` and
  `no-dates` only judge real content pages and do not fire when the sample
  has none.
- Local rules (`no-click-to-call`) only apply to sites that declare a local
  business in JSON-LD (`site.nap.localBusiness`); elsewhere Local is not
  measured.
- robots.txt rules that open with a wildcard (`Disallow: */cart/`) now match,
  as they do for Google.
- A link that only repeats a URL or domain written in the question no longer
  counts as a citation or a source, for the brand and for competitors.
- For Codex CLI and Claude Code, "in sources" now counts only pages the agent
  fetched or found in a search, not links read from its own answer text.
  Reports written before this change keep their stored analysis.

## [0.2.1] - 2026-12-08

### Changed

- Publish on npm under the scoped name `@axeeh/geocheck` (the CLI binary stays
  `geocheck`) to satisfy npm's package-name similarity policy. Updated
  `action.yml` and README examples accordingly.

## [0.2.0] - 2026-12-07

### Added

- `geocheck visibility` (experimental): asks ChatGPT, Perplexity, Gemini and Claude (their
  APIs, web search on, your keys) the questions customers ask and reports
  mention, citation and source rates with 95% intervals, position among the
  brands named, share of voice against competitors, the most cited sites and
  a per-question table. `--runs`, `--dry-run`, and `--baseline` comparisons
  that mark changes within sampling noise. Failed calls are not measured,
  never "not mentioned".
- `geocheck visibility --engines codex,claude-code` (experimental): runs the
  same prompts through the signed-in Codex and Claude Code CLIs (your ChatGPT
  or Claude subscription, no per-call billing). Each call runs in an empty
  temporary folder with a minimal allowlisted environment (no API keys or host
  tokens forwarded), shell tool disabled (`--disable shell_tool` on Codex,
  `WebSearch,WebFetch` only on Claude Code), secret redaction on responses,
  default concurrency 1, and strict terminal completion checks.
- `geocheck logs`: AI search crawlers, live-answer fetches (the pages
  ChatGPT-User, Perplexity-User and Claude-User read), training crawlers,
  answer engines refused with 401/403/429, and visits from AI assistants by
  referrer or `utm_source`, from combined or JSON logs, plain or gzipped.
- `geocheck ga4`: the regex and steps for a GA4 "AI assistants" channel.
- Public `runVisibility`, `analyzeAnswer`, `compareVisibility`,
  `analyzeLogFiles`, `classifyUserAgent`, `classifyReferrer` and related APIs.
- `geocheck serve`: an interactive local dashboard for a site, a localhost
  URL or a folder on disk, with two separate 0-100 scores (SEO and GEO),
  pillar breakdowns, findings ranked by points gained with bilingual
  (English and Italian) fixes and snippets, a what-if simulator, history and
  an evidence view. Loopback-only, with Host and Origin checks.
- Separate SEO and GEO scores (`computeDualScore`, `toDashboardReport`) and
  new rules: `nosnippet`, `same-as-missing`, `no-dates`, `no-author`,
  `citation-url-invalid`, `no-structured-content`, `heading-skip` and the
  informational `ai-training-blocked:<bot>`.
- Self-contained HTML reports with severity/category filters, search, readable
  page evidence, and explicit coverage limits. Reports work offline.
- `--baseline` JSON audit comparisons in text, Markdown, JSON, and HTML.
- `--fail-on-new` CI gate for new or severity-escalated findings; missing
  measurements and smaller samples are not reported as confirmed fixes.
- Per-URL search crawler rules, canonical target status/redirect/noindex checks,
  and informational noindex findings outside the sitemap.
- Public `formatHtml`, `compareAudits`, `readBaseline`, and `evaluateRobots` APIs.

### Fixed

- Robots wildcard/end-anchor matching, repeated matching groups, Allow precedence,
  and encoded paths. Failed robots responses leave rules unknown.
- User-triggered fetch restrictions are informational, not search penalties.
- Internal links are explored even when a sitemap exists; actual sitemap
  membership is used for noindex conflicts.
- Crawler summaries no longer count partial restrictions as fully allowed.

## [0.1.0]

### Added

- `geocheck <url>` CLI with text, Markdown and JSON output.
- Crawl checks: redirects, duplicate host, robots.txt, sitemap and sitemap
  indexes, status of every sitemap URL, `noindex` pages in the sitemap.
- On-page checks: title, description, canonical, viewport, `lang`, H1, image
  `alt`, Open Graph image, thin pages, broken JSON-LD, duplicates.
- AI readiness checks: robots.txt rules for 10 AI crawlers (search and
  training kept apart), JavaScript-only content, business entity in JSON-LD,
  split entities, question headings, answer blocks, `llms.txt`.
- Local checks: click-to-call links, phone mismatch with `--phone-prefix`.
- Explainable 0-100 score per category and overall.
- `--fail-on` and `--min-score` for CI, and a GitHub Action.
- Optional PageSpeed Insights mobile scores with `--pagespeed`.
- Works on `localhost` dev servers, mapping the sitemap to local paths.
- When the home page redirects to another host (apex to www), the final host
  is audited, so its own canonical and sitemap are not flagged as foreign.
- Sitemap URLs that redirect to a page already audited are not counted twice.
