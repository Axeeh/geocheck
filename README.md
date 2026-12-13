# geocheck

**How findable is a website on Google and in AI answer engines?**

geocheck looks at a site the way search engines and AI answer engines
(ChatGPT search, Perplexity, Claude, Google AI Overviews) meet it:

- Can their crawlers get in?
- Is the content in the HTML they receive, or drawn later by JavaScript?
- Is the business described as one clear entity?
- Is there anything short and clear enough to quote?

It answers with two scores, **SEO** and **GEO**, and a list of findings. Each
finding is a measurement, tied to the page or file where it was seen. A
second set of commands then measures the outcome: whether AI engines actually
name and cite the site.

Zero runtime dependencies, Node 20 or later. It works on live sites, on a dev
server (`http://localhost:4321`) and, in the dashboard, on a folder on disk,
so you can check a site before it launches.

## Quick start

```bash
npx @axeeh/geocheck example.com      # audit a site in the terminal
npx @axeeh/geocheck serve            # open the local dashboard
```

To get a `geocheck` command, install it globally:

```bash
npm install -g @axeeh/geocheck
geocheck example.com
```

The examples below use `geocheck`. With `npx`, write `npx @axeeh/geocheck`
instead.

```
geocheck  https://www.example.com/  2026-12-08
30 pages audited (sitemap and internal links), 35 URLs in sitemap
Coverage limited by --max-pages or --max-check; this is a sample, not the whole site.

SEO 96/100  ·  GEO 84/100
Score  87/100
  Crawl & index  ████████████████████ 100
  On-page        █████████████████░░░  86
  AI readiness   ██████████████░░░░░░  69
  Local          ████████████████████ 100

Crawlers: 10 allowed, 0 partial, 2 blocked (PerplexityBot [search], GPTBot [training])
AI signals: 4 question headings, 2 answer blocks, llms.txt absent

Issues (1 high, 3 medium, 5 low, 1 info)
  HIGH   ai     PerplexityBot is blocked in robots.txt: the site cannot be fetched to answer questions in that engine  https://www.example.com/robots.txt
  MEDIUM ai     The business appears as 2 different entities in JSON-LD: https://www.example.com/#org | https://www.example.com/#bakery  JSON-LD
  MEDIUM onpage Duplicate meta description  /menu, /menu/drinks
  MEDIUM onpage 3/12 images have no alt attribute  /gallery
  LOW    ai     No llms.txt (a weak signal: no major engine has confirmed using it)  https://www.example.com/llms.txt
  LOW    ai     No byline or author metadata detected on this article-like page  /blog/opening-hours
  LOW    ai     No external profile links (sameAs) in detected business or organization JSON-LD  JSON-LD
  LOW    onpage Heading levels skip from H2 to H4  /blog/opening-hours
  LOW    onpage Title is 78 characters (Google cuts around 60)  /about
  INFO   ai     GPTBot is disallowed in robots.txt for AI training  https://www.example.com/robots.txt
```

The terminal lists up to 15 findings. `--format md`, `json` or `html` gives
the full list.

## What you can do with it

| Goal | Command | Read more |
|---|---|---|
| Audit a site from the terminal | `geocheck example.com` | [CLI reference](docs/cli.md) |
| Explore findings, fixes and score simulations | `geocheck serve` | [Dashboard](docs/dashboard.md) |
| Share an offline report | `geocheck example.com --format html -o report.html` | [CLI reference](docs/cli.md#share-a-report) |
| Catch regressions between releases | `geocheck example.com --baseline before.json --fail-on-new high` | [CLI reference](docs/cli.md#compare-audits) |
| Gate a CI job | `uses: Axeeh/geocheck@v0` | [CLI reference](docs/cli.md#github-action) |
| Ask AI engines your customers' questions | `geocheck visibility visibility.json` | [AI visibility](docs/visibility.md) |
| Check by hand that those mentions are real | `geocheck label report.json`, then `geocheck eval report.json` | [AI visibility](docs/visibility.md#checking-the-matching-by-hand) |
| Find AI crawlers and assistant visits in server logs | `geocheck logs access.log` | [AI visibility](docs/visibility.md#geocheck-logs) |
| Group AI assistant visits in GA4 | `geocheck ga4` | [AI visibility](docs/visibility.md#geocheck-ga4) |
| Use it from TypeScript | `import { runAudit } from "@axeeh/geocheck"` | [Library](docs/library.md) |

## What the audit checks

| Category | In short |
|---|---|
| **Crawl & index** | https and redirects, www vs. apex, robots.txt, sitemap and the status of its URLs, `noindex` conflicts, search crawler blocks per URL |
| **On-page** | title, meta description, canonical and its target, viewport, `lang`, headings, image `alt`, Open Graph image, thin pages, broken JSON-LD, page weight, duplicates, optional PageSpeed |
| **AI readiness** | rules for AI search crawlers, training crawlers and user-triggered fetchers, JavaScript-rendered text, `nosnippet`, entity markup and `sameAs`, question headings, quotable answer paragraphs, lists and tables, dates, authors, quotation sources, `llms.txt` |
| **Local** | only for sites that declare a local business: clickable phone or WhatsApp links, phone numbers that disagree with the JSON-LD |

Every rule has a stable id, a severity, a scope and a reason in
[docs/checks.md](docs/checks.md).

Three groups of crawlers are kept apart, because blocking them means
different things:

- **AI search crawlers** (OAI-SearchBot, PerplexityBot, Claude-SearchBot)
  build the index an engine answers from. Blocking one is a high finding.
- **Training crawlers** (GPTBot, ClaudeBot, Google-Extended, CCBot,
  Applebot-Extended) collect data for model training. Blocking them is a
  legitimate choice, reported as `info` with no score cost.
- **User-triggered fetchers** (ChatGPT-User, Claude-User) read a page because
  a person asked. Restrictions are informational: OpenAI states that
  ChatGPT-User does not decide Search eligibility, and robots.txt may not
  apply to user-initiated requests.

These are the rules a site **declares**, not a live test of what a real bot
can reach.

## Scores

The audit gives two independent scores from 0 to 100:

- **SEO**: can Google and Bing crawl, index and understand the site?
- **GEO**: can AI answer engines fetch the pages, identify the organization
  and quote the content?

Each is a weighted mean of pillars, and a finding can cost points in one,
both or neither. The terminal also prints an older **overall score**, which
`--min-score` and the GitHub Action use.

None of these is a ranking factor. Nobody outside Google or OpenAI knows
their weights, and geocheck does not pretend to. Use the scores to compare a
site with itself over time. Formulas, pillar weights and the per-rule table:
[docs/scores.md](docs/scores.md).

## What "not measured" means

Much of what is written about GEO is advice you cannot verify. geocheck
sticks to what it can measure from the outside, and says so when it could
not measure something:

- A robots.txt that did not load is *unknown*, never *missing*.
- A site that does not answer stops the audit with exit code `2` instead of
  producing a page of invented problems.
- When bot protection (DataDome, Cloudflare, Akamai and others) answers in
  place of the pages, those pages are *not measured*. The categories they
  would have measured get no score instead of a perfect one, and whatever
  could still be read (robots.txt, sitemap, llms.txt) stays in a partial
  report.
- A sampled audit says it is a sample. `--max-pages` picks pages across
  sections and templates, stays under the path you asked for, and follows
  only links robots.txt lets Googlebot crawl. See
  [docs/cli.md](docs/cli.md#which-pages-are-sampled).
- A failed AI engine call is left out of every rate, never counted as "not
  mentioned".

## Dashboard

```bash
geocheck serve
```

Opens `http://127.0.0.1:4747`. Type a site, a dev server or a folder on disk.
You get the SEO and GEO scores split into pillars, and for every finding how
many points it costs, why it matters and how to fix it, with a snippet to
copy. Tick findings as fixed to see the scores you would get, filter for
quick wins and compare with the previous run. English and Italian, light and
dark themes, works offline. The server listens on loopback only.

Its AI visibility section runs the measurement described below from a form:
write the questions, confirm the number of calls, read who gets named and
follow the trend over time.
[docs/dashboard.md](docs/dashboard.md)

## Measure AI visibility (experimental)

An audit says whether a site is ready to be cited. `geocheck visibility`
measures whether it is: it asks ChatGPT, Perplexity, Gemini and Claude the
questions your customers ask, with web search on, and records how often they
mention you, cite your site or list it among their sources, and who they
name instead.

```bash
geocheck visibility --init > visibility.json      # example config to edit
geocheck visibility visibility.json --runs 3 --dry-run
geocheck visibility visibility.json --runs 3 --dir runs/2026-12 --format json -o 2026-12.json
geocheck visibility visibility.json --runs 3 --dir runs/2027-01 --baseline 2026-12.json
```

It uses API keys from the environment (billed per call by each provider), or
the Codex and Claude Code CLIs you are signed in to
(`--engines codex,claude-code`, counted against your subscription). Rates
carry confidence intervals, and changes within sampling noise are flagged as
such. API engines and CLI agents are reported as separate channels and never
pooled.

```
             Mentioned         Cited             In sources  Position  Share of voice
All engines  67% (49%-81%)     50% (33%-67%)     50%         1         33%
ChatGPT      67% (42%-85%)     100% (80%-100%)   100%        1         33%
Gemini       67% (42%-85%)     0% (0%-20%)       0%          1         33%
```

`geocheck logs` reads server access logs for AI crawlers, the pages live
answers read and visits from assistants. `geocheck ga4` prints a regex and
the steps for an "AI assistants" channel in Google Analytics.
[docs/visibility.md](docs/visibility.md)

## What it does not do

- It does not run JavaScript. That is on purpose: most AI crawlers do not
  either, so "the text only appears after JavaScript" is one of the findings.
- A clean audit is not proof of being cited. `geocheck visibility` measures
  that.
- It does not read Google Search Console, Google Analytics, business listings
  or reviews. Local visibility beyond the site itself needs those.
- It does not fix anything. Every finding says what was measured and where.

## Roadmap

- [x] Resumable visibility runs, written to disk atomically as answers arrive
- [x] Typed prompt panels with control questions
- [x] Brand matching for every script, and internationalized domain names
- [x] Separate API and CLI channels in visibility summaries and reports
- [x] Bootstrap intervals clustered by question
- [x] Manual answer labels to validate the matching (`label` and `eval`
      commands)
- [x] Visibility measurements, history and trend in the dashboard
- [ ] `hreflang` and multi-language checks
- [ ] Verify AI crawler IPs against the operators' published ranges

## Documentation

| Page | Contents |
|---|---|
| [docs/cli.md](docs/cli.md) | Every command and option, exit codes, sampling, HTML reports, baselines, GitHub Action |
| [docs/checks.md](docs/checks.md) | Every rule: id, severity, scope and reason |
| [docs/scores.md](docs/scores.md) | How the overall, SEO and GEO scores are computed |
| [docs/dashboard.md](docs/dashboard.md) | The local dashboard, its safety model and HTTP API |
| [docs/visibility.md](docs/visibility.md) | `visibility`, `logs` and `ga4` |
| [docs/library.md](docs/library.md) | The TypeScript API |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Development setup and guidelines |
| [CHANGELOG.md](CHANGELOG.md) | Release notes |

## Development

```bash
pnpm install
pnpm test
pnpm run typecheck
pnpm run build
pnpm dev https://example.com
```

Tests need no Internet connection, API key or agent CLI. See
[CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
