# Dashboard

```bash
geocheck serve
```

This opens a dashboard at `http://127.0.0.1:4747`. It runs on your computer, in
English or Italian, with a light and a dark theme. It has two sections: **Site
audit** and **AI visibility**. The options are in the
[CLI reference](cli.md#geocheck-serve).

![The site audit: SEO and GEO scores, split into pillars](https://raw.githubusercontent.com/Axeeh/geocheck/main/docs/images/dashboard.png)

## Site audit

### What you can type

| Input | What happens |
|---|---|
| `example.com`, `https://www.example.com/shop` | Audits the live site |
| `http://localhost:3000` | Audits a dev or preview server. Checks that need a real domain are reported as not measured |
| `C:\sites\shop`, `~/site/dist`, `./public` | Serves the folder on a temporary local port and audits it like a deployed site, with `index.html`, clean URLs and `404.html` |

A path is treated as a folder only when it looks like a path and exists.

### What you get

- **Two scores**, SEO and GEO, split into pillars. A pillar that could not be
  measured says so. [Scores](scores.md) explains the formula.
- **Findings with fixes.** Each one says how many points it costs, why it matters
  and how to fix it, often with a snippet to copy.
- **A simulation.** Tick findings as fixed and the scores update, using the same
  formula as the audit.
- **Quick wins**, filters by effort, and a comparison with the previous audit of
  the same site.
- **The evidence**: audited pages, passed checks, crawler rules, sitemap and
  structured data. You can export JSON or print the report.

The last 100 audits are kept.

## AI visibility

This is the same measurement as [`geocheck visibility`](visibility.md), without a
config file.

![An AI visibility report: how often the business is named and cited, and who else is](https://raw.githubusercontent.com/Axeeh/geocheck/main/docs/images/visibility.png)

1. **Write the questions.** Enter the business, its site, its competitors and the
   questions customers ask, one per line. Questions that name the business and
   control questions have their own fields, because they are counted apart. You
   can also load a `visibility.json`.
2. **Choose the engines.** An API engine is available when its key was in the
   environment when you started `geocheck serve`. A CLI agent is available when
   its command is installed, and is never selected for you, because it uses your
   subscription limits.
3. **Confirm the calls.** You see how many calls will be made, to which models,
   and which ones are billed. Nothing is asked before you confirm. The Anthropic
   API can split a long answer into up to four billed requests, so the highest
   possible number is shown too, and never exceeded.
4. **Follow the run.** Answers appear as they arrive. You can leave the page and
   come back, or stop and ask only the missing questions later.

### Reading the report

The report shows how often the business is named, cited and found among the
sources, each with a 95% interval. Below are the other businesses that get named,
the sites AI cites most, and every answer in full.

When the panel has different kinds of questions, the main rates cover discovery
questions only: questions that name the business would inflate them. API engines
and CLI agents always have separate sections.

**Repeat these questions** runs the same panel again and adds a trend and a
comparison. It tells you which changes are within normal variation and whether an
engine changed model. Hollow points are incomplete measurements. Measurements
belong to one trend when the domain and the questions match, so a JSON report
from the command line joins in when you open it here.

To check how reliable the counts are, use **Download JSON** and then
[`geocheck label` and `geocheck eval`](visibility.md#check-the-matching-by-hand).

### What is kept

Measurements are stored in `~/.geocheck/history/visibility` and are never removed
automatically, because the answers cost money or quota. Delete them from the
dashboard when you no longer need them. The form is remembered in the browser
until you change it or choose "Clear the form".

### Stopping

- **Stop** sends no new request. Answers already requested are waited for and
  saved. An Anthropic answer that still needed another request is recorded as
  failed.
- **Ctrl+C** in the terminal does the same and then closes the dashboard. On
  macOS and Linux the terminal also sends Ctrl+C to a running Codex or Claude
  Code process, so that one answer may be recorded as failed. Use Stop first to
  keep it.
- Failed calls are never repeated on their own, because they may have been
  billed.

## Privacy and safety

- The server listens on `127.0.0.1` only, and answers only when the `Host` header
  is its own address. This blocks DNS rebinding.
- Requests that change something need an `Origin` from the dashboard itself, so
  another website open in your browser cannot start audits or read folders.
- The interface loads nothing from other sites, and text from audited pages is
  always inserted as text.
- API keys stay in the server's environment. The browser only learns whether an
  engine is available.
- A measurement sends your questions, and the location if you set one, to the
  engines you chose. An audit contacts the site you audit, and Google if you ask
  for PageSpeed. Nothing else leaves your computer.

## HTTP API

The dashboard talks to a small local API. Every shape is a TypeScript type in
[`src/dashboard/contract.ts`](../src/dashboard/contract.ts), exported by the
package. The API serves the dashboard and may change between minor versions.

**Audits**

| Request | Answer |
|---|---|
| `POST /api/audits` with `{ target, maxPages?, phonePrefix?, pageSpeed? }` | `202 { id }`. `400` for a bad target or option, `429` when two audits are running |
| `GET /api/audits/:id/events` | Server-sent events: `progress`, then `done` or `error`. Late listeners get the earlier events too |
| `GET /api/audits/:id` | `200 DashboardReport`, `202` while running, `502` when the site did not answer, `404` |
| `GET /api/history` | `200 HistoryEntry[]`, newest first |
| `DELETE /api/history/:id` | `204` |

**AI visibility**

| Request | Answer |
|---|---|
| `GET /api/visibility/engines` | `200 VisibilityEngineInfo[]`. Never includes keys |
| `POST /api/visibility/plan` with `{ config, engines, runs? }` | `200 VisibilityPlan`. Asks nothing |
| `POST /api/visibility` with `{ plan, confirmCalls }` | `202 { id }`. `400` unless `confirmCalls` equals the plan's `calls`, or when the plan is gone. `429` when a measurement is running |
| `GET /api/visibility/running` | `200 VisibilityRunning`, or `null` |
| `GET /api/visibility/:id/events` | Server-sent events with `VisibilityProgress` |
| `POST /api/visibility/:id/stop` | `202` |
| `POST /api/visibility/:id/resume` with `{ confirmCalls }` | `202 { id }`. Asks only the missing questions |
| `POST /api/visibility/import` with a JSON report | `201 { id }`, or `200 { id }` when it is already stored |
| `GET /api/visibility/:id` | `200 VisibilityRun`, `202` while running, `502` when no engine answered, `404` |
| `GET /api/visibility` | `200 VisibilityHistoryEntry[]`, newest first |
| `DELETE /api/visibility/:id` | `204` |

A plan starts one measurement, even if the request arrives twice, and never sends
more requests than its `maxRequests`. Only one measurement runs at a time.
