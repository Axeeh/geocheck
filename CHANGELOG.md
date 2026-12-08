# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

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
