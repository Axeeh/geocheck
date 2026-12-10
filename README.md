# geocheck

**How findable is a website on Google and in AI answer engines?**

geocheck audits a site the way search engines and AI answer engines
(ChatGPT search, Perplexity, Claude, Google AI Overviews) meet it: can their
crawlers get in, is the content in the HTML they receive, is the organization
described as an entity, is there anything short and clear enough to quote.
It gives explainable scores and a list of findings, each one a measurement
with the page or file it was measured on.

Zero runtime dependencies, Node 20+. Works on live sites, on a dev server
(`http://localhost:4321`) and, in the dashboard, on a folder on disk, so you
can check a site before it launches.

## Install

Run it once without installing:

```bash
npx @axeeh/geocheck example.com      # audit a site in the terminal
npx @axeeh/geocheck serve            # open the local dashboard
```

Or install it globally to get the `geocheck` command used in the rest of this
README:

```bash
npm install -g @axeeh/geocheck
geocheck example.com
```

With `npx`, replace `geocheck` with `npx @axeeh/geocheck` in any example
below.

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

Up to 15 findings are listed in the terminal; `--format md`, `json` or `html`
gives the full list.

## Why

SEO tools are everywhere. Very few tell you whether an AI answer engine can
read and cite your site, and much of what is written about "GEO" is advice
you cannot verify. geocheck sticks to what can be measured from the outside
and says so when it could not measure something: a robots.txt that did not
load is reported as *unknown*, never as *missing*, and a site that does not
answer stops the audit (exit code `2`) instead of producing a page of
invented problems. When bot protection (DataDome, Cloudflare, Akamai and
others) answers in place of the pages, those pages are reported as *not
measured* (`bot-protection`), not as broken, and the categories they would
have measured get no score instead of a perfect one. Whatever could still be
read (robots.txt rules, sitemap URLs, llms.txt) stays in a partial report. If
the wall answers the home page and no page, robots.txt rule or sitemap URL
could be read, neither score has anything to stand on and the audit stops
with exit code `2`, like an unreachable site.

### Which pages are sampled

With `--max-pages`, geocheck audits a sample. It stays under the path you
asked for (`example.com/it/` audits `/it/`, and reads the sitemap files for
that section first), takes one URL per section and template in turn instead
of the first entries of the sitemap (so a news site is not judged on its tag
pages alone), skips query-string variants that declare an already audited
page as canonical, and follows only internal links that robots.txt lets
Googlebot crawl. Sitemap URL status checks (`--max-check`) are spread the
same way.

## What it checks

| Category | Checks |
|---|---|
| **Crawl & index** | http to https redirect, www and apex answering as two sites, redirect chains, robots.txt (missing vs. unreadable), Googlebot and Bingbot rules, sitemap (and sitemap indexes), the status of up to `--max-check` sitemap URLs, URLs on another host, `noindex` pages listed in the sitemap, intentional indexing exclusions outside it, per-URL search crawler restrictions |
| **On-page** | title, meta description, canonical (missing, foreign, invalid, and whether its target errors, redirects or is `noindex`), viewport, `lang`, H1, skipped heading levels (`heading-skip`), image `alt`, Open Graph image, thin pages, broken JSON-LD, heavy HTML, duplicate titles and descriptions, self-serving ratings, optional PageSpeed mobile score |
| **AI readiness** | robots.txt rules for AI search crawlers, training crawlers (`ai-training-blocked:<bot>`, informational) and user-triggered fetchers, pages whose text appears JavaScript-rendered (heuristic: few words and many scripts in the served HTML), `nosnippet` and `max-snippet:0` preview controls, structured data (JSON-LD) on the home page, the same business or organization split across different `@id`s, missing `sameAs` profile links (`same-as-missing`), headings phrased as questions, 40-60 word answer paragraphs, lists and tables on long pages (`no-structured-content`), content dates (`no-dates`), authors on article-like pages (`no-author`), invalid quotation `cite` URLs (`citation-url-invalid`), `llms.txt` |
| **Local** | only for sites that declare a local business in JSON-LD: clickable phone or WhatsApp links, phone numbers that differ between the page and the JSON-LD |

Every rule has a stable id, a severity, a scope and a reason in
[docs/checks.md](docs/checks.md).

Blocking a **training** crawler (GPTBot, ClaudeBot, Google-Extended, CCBot,
Applebot-Extended) is a legitimate choice: it is reported as `info` with no
score cost. AI search crawlers (OAI-SearchBot, PerplexityBot,
Claude-SearchBot) are checked separately from user-triggered fetchers
(ChatGPT-User, Claude-User). Restrictions on user-triggered fetchers are
informational, not a search indexing penalty: OpenAI states that ChatGPT-User
does not determine Search eligibility, and robots.txt may not apply to
user-initiated requests.

The robots parser combines repeated matching groups, supports `*` and `$`,
compares URL paths and queries using the most specific rule, and lets `Allow`
win ties. Site summaries distinguish full blocks from partial restrictions,
and each audited URL is checked against search crawler rules too. These are
**declared rules**, not a live test of what a real bot can access. Server
errors, rate limits and network failures leave rules unknown rather than
claiming that a robots.txt file is missing or that crawling is allowed.

## Scores

geocheck computes two kinds of score from the same findings. Neither is a
ranking factor: nobody outside Google or OpenAI knows their weights, and
geocheck does not pretend to. Use them to compare a site with itself over
time.

**Overall score** (`result.score`, the `Score` line in the terminal). Four
categories (crawl, on-page, AI readiness, local) start at 100 and lose points
for every rule that fired: high 20, medium 8, low 3, info 0. A rule that
fires on the whole site counts once; a rule that fires on pages costs
between half and twice its weight, depending on the share of pages it
affects (`0.5 + 1.5 x share`: one page out of ten costs 0.65 times the
weight, every page twice). The overall score weights crawl 30%, on-page 25%,
AI readiness 30%, local 15%, over the categories that were measured: with no
page read, on-page and local are `null` ("not measured"), and local is also
`null` on a site that does not declare a local business. Five newer rules (`nosnippet`, `same-as-missing`, `no-dates`,
`no-author`, `heading-skip`) affect only the SEO and GEO scores so legacy
`--min-score` thresholds and 0.1.0 baselines stay comparable. This is the
score `--min-score`, the GitHub Action's `min-score` and `--baseline` score
deltas use.

**SEO and GEO scores** (`result.scores`, the `SEO ... GEO ...` line in the
terminal and the two scores in the dashboard). Each is a weighted mean of
pillars with its own per-rule weights: SEO has crawl 35%, on-page 30%,
technical 25%, local 10%; GEO has access 35%, identity 25%, content 25%,
attribution 12%, optional signals 3%. Pillars that nothing measured (no page
could be read) or that do not apply (Local on a site that is not a local
business) carry `measured: false` and are left out, with the other weights
rescaled. When no pillar of a score was measured (for example a wall hid
every page and robots.txt, so GEO has only llms.txt, and optional signals
alone are not a GEO score), its value is `null` and it is shown as "not
measured", never 0. Page-scoped findings use the same `0.5 + 1.5 x share` scale. A
finding can cost points in one score, in both, or in neither. `runAudit` returns both values in `result.scores`;
`computeDualScore(result)` returns the full pillar breakdown and per-finding
impact. No CLI threshold reads these scores yet.

## Dashboard

```bash
geocheck serve
```

Opens an interactive dashboard at `http://127.0.0.1:4747`. Type a site
(`example.com`), a dev server (`http://localhost:3000`) or a folder on disk
(`C:\sites\shop`, `~/projects/site/dist`): geocheck serves the folder itself
on a temporary loopback port and audits it like a deployed site.

You get the separate **SEO** score (can Google and Bing crawl, index and
understand it) and **GEO** score (can AI answer engines fetch it, identify
the organization and quote it), each split into pillars. Every finding says
how many points it costs, why it matters and how to fix it, with a snippet
to copy. Tick findings as fixed to see the scores you would get, filter for
quick wins, compare with the previous run of the same site, and browse the
evidence (crawler rules, sitemap, structured data). English and Italian
interface, light and dark themes, works offline.

The server listens on loopback only, refuses other host names and cross-site
requests, and keeps reports in `~/.geocheck/history`. Options: `--port`
(`0` picks a free port), `--no-open`, `--history-dir`. Details and the HTTP
API: [docs/dashboard.md](docs/dashboard.md).

## Measure AI visibility (experimental)

An audit says whether a site is ready to be cited. These commands measure
whether it is, with the same questions every month:

```bash
geocheck visibility --init > visibility.json      # prints a 5-question example config; edit it first
geocheck visibility visibility.json --runs 3 --dry-run
geocheck visibility visibility.json --runs 3 --format json -o 2026-12.json
geocheck visibility visibility.json --runs 3 --baseline 2026-12.json
geocheck logs access.log                           # AI crawlers, live-answer fetches, visits from assistants
geocheck ga4                                       # prints a regex and steps for a GA4 channel
```

### `geocheck visibility`

By default it asks ChatGPT (OpenAI API), Perplexity, Gemini and Claude
(Anthropic API) through their APIs, with web search on, using every engine
whose key is in the environment (`OPENAI_API_KEY`, `PERPLEXITY_API_KEY`,
`GEMINI_API_KEY` or `GOOGLE_API_KEY`, `ANTHROPIC_API_KEY`). Keys are read
only from the environment, never from the config, and each API call is
billed by its provider. For every answer it records whether the brand is:

- **Mentioned**: the brand, an alias or the domain appears in the answer text.
- **Cited**: the answer links a page on your domain (or a subdomain).
- **In sources**: a page on your domain was cited or listed among the pages
  the engine consulted.
- **Position**: mean rank across answers that mention your brand, ordered
  only among the brands *declared in your config* (you and your competitors);
  1 is first. Other brands the engine names are not ranked.
- **Share of voice**: your mentions divided by all mentions of you and your
  declared competitors.

It also lists the sites the engines cite most and a per-question table.
Rates carry 95% Wilson intervals. A second table gives 95% bootstrap
intervals for mentions, citations and source inclusion by resampling whole
questions. This keeps repeated answers to the same question together.
Typed panels also get rates by kind of question, so discovery is read apart
from brand questions, which name you. A link that only repeats a URL from the
question is not counted as a citation.
Failed calls are counted separately, and `--baseline` flags changes within
sampling noise. Calls are not retried automatically, so an answer whose billing is
uncertain is never paid twice: with `--dir`, rate-limited slots resume on the
next run and `--retry-errors` re-runs failed ones.

Illustrative summary excerpt from `geocheck visibility`:

```
             Mentioned         Cited             In sources  Position  Share of voice
All engines  67% (49%-81%)     50% (33%-67%)     50%         1         33%
ChatGPT      67% (42%-85%)     100% (80%-100%)   100%        1         33%
Gemini       67% (42%-85%)     0% (0%-20%)       0%          1         33%
```

### No API keys: the Codex and Claude Code CLIs

`--engines codex,claude-code` runs the Codex and Claude Code CLIs you are
already signed in to. Calls count against your ChatGPT or Claude
subscription's usage limits instead of being billed one by one. These
engines are never picked by default. Each call:

- runs in a new empty temporary folder with a minimal allowlisted
  environment (OS, path, locale, proxy/TLS certificate and CLI config
  directory variables only), excluding provider API keys and other unlisted
  host environment variables;
- runs Codex with `codex exec` in a read-only sandbox, with
  `--disable shell_tool` and `shell_environment_policy.inherit=none`;
- runs Claude Code with `claude -p --safe-mode`, with only `WebSearch` and
  `WebFetch` enabled;
- receives the question on stdin, has common credential patterns redacted
  from the answer, and is rejected if the process times out, exits non-zero
  or does not report a complete run;
- runs one at a time by default (`--concurrency 1`); a call that hits a
  subscription limit is left out of every rate as rate-limited, and with
  `--dir` that engine pauses and resumes on the next run.

These answers come from coding agents with their own instructions, not from
the consumer ChatGPT or Claude apps: follow their trend month to month, do
not read them as what a customer sees. API engines and CLI agents are kept as
separate channels: mixed runs render `All API engines` and `All CLI agents`
separately (no pooled `All engines` row), expose per-channel summaries in
`summary.byChannel` (`summary.overall` stays in JSON only for compatibility),
and compare each channel separately in `comparison.byChannel`. Check your
provider's subscription terms before running large automated batches.

### Current limits

`visibility` is experimental:

- Runs are held in memory and written at the end unless `--dir` is passed.
- Matching is text matching on word boundaries (`Intl.Segmenter`, guided by
  the config's `language`), with accents folded only in Latin scripts and
  grapheme matching for scripts without spaces. It cannot tell a brand made
  of common words from the words themselves: give such brands a more
  specific alias.

### `geocheck logs` and `geocheck ga4`

`logs` reads Apache/nginx combined logs and JSON lines (Cloudflare, Vercel,
Netlify log drains, nginx JSON), plain or `.gz`, or `-` for stdin: AI search
crawlers, the pages live answers read (ChatGPT-User, Perplexity-User,
Claude-User), training crawlers, answer engines your firewall refuses
(401, 403, 429), and people arriving from an assistant. User agents can be
spoofed: counts are what clients claimed to be.

`ga4` does not connect to Google Analytics. It prints a regular expression
and the steps to create an "AI assistants" channel group in your GA4
property by hand.

Details: [docs/visibility.md](docs/visibility.md).

## Usage

```bash
geocheck <url> [options]
geocheck serve [--port 4747] [--no-open] [--history-dir <dir>]
geocheck visibility <config.json> [options]
geocheck visibility --init
geocheck logs <file...> [--format text|md|json] [-o <file>]
geocheck ga4
```

Audit options:

| Option | Default | |
|---|---|---|
| `--format <text\|md\|json\|html>` | `text` | Output format |
| `-o, --output <file>` | | Write the report to a file, print a short summary |
| `--max-pages <n>` | `30` | Pages to parse |
| `--max-check <n>` | `200` | Sitemap URLs to status-check |
| `--phone-prefix <+cc>` | | Country calling code prepended to local numbers without a `+` (e.g. `+1` or `+39`); prepends the code as-is without stripping a national leading `0` |
| `--fail-on <level>` | `never` | Exit 1 if an issue at `high`, `medium` or `low` or above exists |
| `--min-score <n>` | | Exit 1 if the overall score (`result.score.overall`) is below `n` |
| `--baseline <file>` | | Compare with a previous `--format json` audit of the same origin |
| `--fail-on-new <level>` | | With `--baseline`, exit 1 for new or severity-escalated findings at `high`, `medium` or `low` or above |
| `--pagespeed` | | Add PageSpeed Insights mobile scores for the home page (reads `PAGESPEED_API_KEY` if set) |
| `--timeout <ms>` | `15000` | Per-request timeout |
| `--quiet` | | No progress messages |
| `-h, --help` | | Show help |
| `-v, --version` | | Show the version |

Visibility options (`geocheck visibility --help`):

| Option | Default | |
|---|---|---|
| `--init` | | Print an example config to edit |
| `--engines <list>` | every API engine with a key | `openai`, `perplexity`, `gemini`, `anthropic`, `codex`, `claude-code` |
| `--model <engine=id>` | see `docs/visibility.md` | Model for an engine, repeatable |
| `--runs <n>` | `1` | Times each question is asked per engine (use 3 for a baseline) |
| `--concurrency <n>` | `3` for APIs, `1` with a CLI engine | Parallel calls |
| `--timeout <ms>` | `120000` APIs, `300000` CLIs | Per-call timeout |
| `--format <text\|md\|json>` | `text` | Output format |
| `-o, --output <file>` | | Write the report to a file |
| `--dir <path>` | | Save every answer atomically and resume an interrupted run |
| `--max-calls <n>` | | Stop after at most `n` provider calls, retries and continuations included |
| `--retry-errors` | | With `--dir`, re-run slots stored as failed or pending |
| `--baseline <file>` | | Compare with a previous `--format json` visibility report |
| `--dry-run` | | Show the plan and the number of calls, call nothing |
| `--quiet` | | No progress messages |

Exit codes: `0` done, `1` an audit threshold was hit, `2` nothing was
measured (the site did not answer, or no visibility engine answered), `3`
wrong usage, `70` unexpected internal error.

Pages are seeded from the sitemap, and internal links are also followed.
Without a usable sitemap, the home page is the crawl seed. The page and
sitemap status-check limits are reported as coverage limits, never as a
complete crawl. On `localhost` it reads the local sitemap and maps its URLs
to the dev server, so a site can be checked before it has a domain.

### Share a report

```bash
geocheck https://example.com --format html -o report.html
```

Open the file in a browser, including offline. The report includes scores,
findings, sampled pages, crawler rules and coverage notes. Filter findings by
severity or category, or search a page or rule. Without JavaScript, all
findings remain visible. The file uses no external fonts, scripts or styles,
and page content is escaped before embedding. Reports contain the audited
site's URLs and contact findings, so review them before sharing.

### Compare audits and catch regressions

```bash
geocheck https://example.com --format json -o baseline.json
geocheck https://example.com --baseline baseline.json --format html -o changes.html
geocheck https://example.com --baseline baseline.json --fail-on-new high
```

Comparison identifies new, resolved, unchanged and changed findings using
stable rule ids and locations. Message changes are kept separate from new
findings. A missing or failed page is **unverified**, never a confirmed fix.
Site-wide findings are also unverified when samples differ or are truncated.
Missing optional measurements (such as PageSpeed) do not count as fixes.
Comparisons require the same origin; reports from version 0.1.0 are
accepted too.

`--fail-on-new` considers new findings and severity increases. Existing high
findings do not fail that gate. `--fail-on` and `--min-score` still apply to
the full current report independently. Baselines must be JSON, not HTML or
Markdown.

### In CI

```yaml
- uses: Axeeh/geocheck@v0
  with:
    url: https://staging.example.com
    fail-on: high
```

The action runs `@axeeh/geocheck` through `npx` and writes the Markdown
report to the job summary. Inputs: `url` (required), `fail-on` (`high`,
`medium`, `low` or `never`, default `high`), `min-score` (overall score,
0-100), `max-pages` (default `30`), `version` (npm version of
`@axeeh/geocheck`, default `0.3.0`). Output: `report`, the path of the
Markdown report.

### As a library

```ts
import { runAudit, computeDualScore, formatMarkdown } from "@axeeh/geocheck";

const result = await runAudit({ url: "https://example.com", maxPages: 50 });
console.log(result.score.overall, result.scores?.seo, result.scores?.geo);
console.log(result.issues.filter((i) => i.severity === "high"));

const { scores, findings } = computeDualScore(result);   // pillars and per-finding impact
const markdown = formatMarkdown(result);
```

`result` is an `AuditResult`: `site` (redirects, robots rules per crawler,
sitemap, coverage, contacts, AI measures), `pages` (everything measured per
page), `issues`, `score` (overall and per category), `scores` (`seo` and
`geo`), and `comparison` when compared with a baseline. The `--format json`
output is the same object.

Main exports:

- **Audit**: `runAudit`, `UnreachableError`, `computeScore`,
  `computeDualScore`, `toDashboardReport`, `parsePage`, `parseRobots`,
  `evaluateRobots`, `BOTS`
- **Reports and comparisons**: `formatText`, `formatMarkdown`, `formatHtml`,
  `compareAudits`, `readBaseline`
- **Visibility**: `runVisibility`, `plannedCalls`, `NothingMeasuredError`,
  `readVisibilityConfig`, `askEngine`, `ENGINES`, `analyzeAnswer`,
  `summarize`, `channelSummaries`, `compareVisibility`, `wilson`,
  `formatVisibilityText`, `formatVisibilityMarkdown`
- **Logs and referrers**: `analyzeLogFiles`, `analyzeLogEntries`,
  `parseLogLine`, `formatLogsText`, `formatLogsMarkdown`, `AI_AGENTS`,
  `AI_REFERRERS`, `classifyUserAgent`, `classifyReferrer`, `ga4SourceRegex`

Core audit, dashboard, visibility, log and agent types are exported too.

## What it does not do

- It does not run JavaScript. That is on purpose: most AI crawlers do not
  either, so "the text only appears after JavaScript" is one of the findings.
- The audit itself does not ask an AI engine whether it cites you, so a clean
  report is not proof of being cited. `geocheck visibility` measures that.
- It does not read Google Search Console, Google Analytics, business
  listings or reviews. Local visibility beyond the site itself needs those.
- It does not fix anything. Every finding says what was measured and where.

## Roadmap

- [x] Resumable visibility runs, written to disk atomically as answers arrive
- [x] Typed prompt panels with control questions
- [x] Brand matching for every script, and internationalized domain names
- [x] Separate API and CLI channels in visibility summaries and reports
- [x] Bootstrap intervals clustered by question
- [ ] Manual answer labels to validate the matching (`label` and `eval`
      commands)
- [ ] Visibility history in the dashboard
- [ ] `hreflang` and multi-language checks
- [ ] Verify AI crawler IPs against the operators' published ranges

## Development

```bash
pnpm install
pnpm test
pnpm run typecheck
pnpm run build
pnpm dev https://example.com
```

Rule tests use in-memory fake sites; CLI integration tests use a temporary
loopback-only HTTP server. No Internet connection, API key or agent CLI is
needed. See [CONTRIBUTING.md](CONTRIBUTING.md) and the
[changelog](CHANGELOG.md).

## License

[MIT](LICENSE)
