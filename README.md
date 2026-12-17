# geocheck

[![npm version](https://img.shields.io/npm/v/@axeeh/geocheck)](https://www.npmjs.com/package/@axeeh/geocheck)
[![CI](https://github.com/Axeeh/geocheck/actions/workflows/ci.yml/badge.svg)](https://github.com/Axeeh/geocheck/actions/workflows/ci.yml)
[![Node.js 20+](https://img.shields.io/node/v/@axeeh/geocheck)](https://nodejs.org)
[![License: MIT](https://img.shields.io/npm/l/@axeeh/geocheck)](LICENSE)

**Find out whether Google and AI answer engines can read your website, and
whether they actually mention it.**

geocheck is a command line tool, a local dashboard and a TypeScript library.
It does two separate jobs:

- **Audit a site.** It fetches your pages the way a crawler does and reports
  what gets in the way: blocked crawlers, text that only appears after
  JavaScript runs, conflicting business data, missing metadata. You get an
  **SEO** score, a **GEO** score (generative engine optimization, the same idea
  for AI answers) and a list of findings, each tied to the page where it was
  seen.
- **Measure the result.** It asks ChatGPT, Perplexity, Gemini and Claude the
  questions your customers ask, and counts how often they name you, cite you,
  or name someone else.

It has no runtime dependencies, runs on your machine and needs no account. The
audit is free. Asking AI engines uses your own API keys or subscription.

![The geocheck dashboard: separate SEO and GEO scores, each split into pillars](https://raw.githubusercontent.com/Axeeh/geocheck/main/docs/images/dashboard.png)

## Quick start

You need [Node.js](https://nodejs.org) 20 or later.

```bash
npx @axeeh/geocheck example.com    # audit a site in the terminal
npx @axeeh/geocheck serve          # open the dashboard in your browser
```

To use the shorter `geocheck` command, as the rest of the documentation does,
install it globally:

```bash
npm install -g @axeeh/geocheck
geocheck example.com
```

New here? [Getting started](docs/getting-started.md) walks you from the first
audit to a check that runs in CI.

## What a report looks like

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
  ...
```

## What you can do

| I want to | Run | Guide |
|---|---|---|
| Audit a live site, a dev server or one section | `geocheck example.com` | [Getting started](docs/getting-started.md) |
| See what to fix first, with examples to copy | `geocheck serve` | [Dashboard](docs/dashboard.md) |
| Send someone a report | `geocheck example.com --format html -o report.html` | [CLI reference](docs/cli.md#output-formats) |
| Catch regressions between releases | `geocheck example.com --baseline before.json --fail-on-new high` | [CLI reference](docs/cli.md#comparing-two-audits) |
| Check every deploy in CI | `uses: Axeeh/geocheck@v0` | [CLI reference](docs/cli.md#github-action) |
| Know whether AI engines mention me | `geocheck visibility visibility.json` | [AI visibility](docs/visibility.md) |
| Know how far to trust those numbers | `geocheck label` and `geocheck eval` | [AI visibility](docs/visibility.md#check-the-matching-by-hand) |
| Find AI crawlers in my server logs | `geocheck logs access.log` | [Logs and analytics](docs/logs-and-analytics.md) |
| See visits from AI assistants in Google Analytics | `geocheck ga4` | [Logs and analytics](docs/logs-and-analytics.md#google-analytics-4) |
| Build on top of it | `import { runAudit } from "@axeeh/geocheck"` | [Library](docs/library.md) |

## What the audit checks

| Area | Examples |
|---|---|
| **Crawl and index** | HTTPS and redirects, `www` and apex duplicates, robots.txt, sitemap URLs that fail or redirect, `noindex` conflicts |
| **On-page** | Titles, descriptions, canonicals and their targets, headings, image `alt`, thin pages, broken JSON-LD |
| **AI readiness** | AI search crawlers that are blocked, text that needs JavaScript, `nosnippet`, entity markup, short quotable answers, dates and authors |
| **Local** | Clickable phone numbers that match the structured data. Only for sites that declare a local business |

[Checks](docs/checks.md) lists every rule with its severity and reason, and
[Scores](docs/scores.md) shows exactly what each one costs.

## Principles

- **Findings are measurements.** A finding says what was seen and where. When
  something could not be measured, the report says "not measured": it never
  turns a timeout into a missing file or a failed call into "not mentioned".
- **Scores compare a site with itself.** Nobody outside Google or OpenAI knows
  how their systems weigh a page. The formulas are public and simple, and they
  are not ranking factors.
- **Uncertainty is shown.** AI answers change from one run to the next, so
  rates come with intervals and small changes are labelled as noise.
- **Your data stays with you.** No telemetry. Reports are files on your disk,
  and the dashboard listens on `127.0.0.1` only.

## Limits

- geocheck does not run JavaScript. Most AI crawlers do not either, which is
  why text that needs it is a finding.
- It reads the rules a site declares. It cannot prove that a given crawler
  really gets through a firewall: [server logs](docs/logs-and-analytics.md)
  can.
- It does not read Search Console, Analytics, business listings or reviews.
- It does not change your site.

## Roadmap

- [ ] `hreflang` and multi-language checks
- [ ] Check AI crawler IP addresses against the ranges their operators publish

Ideas and bug reports are welcome in the
[issues](https://github.com/Axeeh/geocheck/issues). Released changes are in the
[changelog](CHANGELOG.md).

## Contributing

The most useful thing you can send is a page where geocheck got something
wrong. [CONTRIBUTING.md](CONTRIBUTING.md) covers that, the development setup
and how to add a rule.

## License

[MIT](LICENSE) © Alessio Carnevale
