# Dashboard

`geocheck serve` starts a local, interactive dashboard on
`http://127.0.0.1:4747` and opens it in the browser. It has two sections:
**Site audit**, below, and [**AI visibility**](#ai-visibility).

```bash
geocheck serve                       # default port 4747, opens the browser
geocheck serve --port 0 --no-open    # any free port, print the URL only
geocheck serve --history-dir ./runs  # keep reports next to the project
```

## What you can type

| Input | What happens |
|---|---|
| `example.com`, `https://www.example.com/shop` | A normal audit of the live site. |
| `http://localhost:3000`, `127.0.0.1:8080` | A dev or preview server. Checks that only make sense on a real domain (http to https, www and apex) are reported as not measured. |
| `C:\sites\shop`, `~/site/dist`, `./public` | A folder on disk. geocheck serves it on a temporary loopback port (`index.html` for folders, `page.html` for clean `/page` URLs, `404.html` when present) and audits it like a deployed site. |

A path is treated as a folder only when it looks like a path and exists.

## What you see

- **Two scores.** SEO answers: can Google and Bing crawl, index and
  understand the site? GEO answers: can AI answer engines (ChatGPT search,
  Perplexity, Claude, Google AI Overviews) fetch the pages, recognise the
  business and quote the content? Each is split into pillars, and a pillar
  that could not be measured says so instead of showing 100.
- **Findings with fixes.** Every finding says how many points it costs in
  each score, why it matters and how to fix it, with a snippet to copy. The
  reasons and fixes are in `src/advice.ts`, in English and Italian.
- **Score simulation.** Tick findings as fixed and the scores are recomputed
  in the browser with the same formula the audit uses, so the simulated
  score is what the next audit would give if nothing else changed.
- **Quick wins and history.** Filter for quick fixes or by effort, and
  compare with the previous run of the same site.
- **Pages and evidence.** A sortable table of audited pages, the checks
  already passed, crawler rules, sitemap and structured data, plus JSON
  export and a print layout.

The interface is in English and Italian, with light and dark themes. How the
scores are computed, with every pillar and rule weight:
[scores.md](scores.md). Like the legacy overall score, they are for
comparing a site with itself over time, not ranking factors.

## AI visibility

The same measurement as [`geocheck visibility`](visibility.md), without the
command line or the config file. Use it to show someone how AI answers talk
about their business.

1. **Write the questions.** Business name, site, competitors and the
   questions customers ask, one per line. Questions that name the business and
   control questions have their own fields and are counted apart. An existing
   `visibility.json` can be loaded instead.
2. **Choose the engines.** An API engine is available when its key was in the
   environment when `geocheck serve` started, a CLI agent when its command is
   installed. Available API engines are selected at first; CLI agents never
   are, because they use up a subscription limit.
3. **Confirm the calls.** The dashboard shows how many calls the measurement
   makes, to which models, and which ones are billed. Nothing is asked before
   you confirm. The Anthropic API can split one long answer into up to four
   billed requests, so with that engine the most requests possible is shown
   too, and the measurement never goes over it.
4. **Watch it run.** Answers appear as they arrive. You can leave the page,
   or stop: the answers already received are kept and the missing ones can be
   asked later. While a measurement runs, the AI visibility page links to it.

The report shows how often the business is named, cited and found in the
sources, each with its 95% interval, next to who else is named, the sites AI
cites most, and every full answer. When the panel has typed questions, the
main rates cover the discovery questions only, because questions that name
the business would inflate them. API engines and CLI agents are always in
separate sections.

Run the same questions again ("Repeat these questions") and the report adds
the trend and a comparison with the previous measurement. It says which
changes are within normal variation and whether an engine changed model in
between. Hollow points in the trend are incomplete measurements.
Measurements belong to the same trend when the domain and the panel
hash match, so a JSON report written by the CLI (`--format json`) joins in
when you open it here.

Measurements are stored in `~/.geocheck/history/visibility` and, unlike
audits, are never removed automatically: the answers cost money or quota.
Closing `geocheck serve` with Ctrl+C during a measurement waits for the calls
already sent and saves them. Stopping sends no new request: an Anthropic
answer that was still waiting for its next request is recorded as failed.
Failed calls are not repeated on their own, because they may have been billed.

The form is kept in the browser's local storage until you change it or use
"Clear the form", so the questions survive a closed tab or a measurement that
got no answer.

## Privacy and safety

- The server binds to `127.0.0.1` only.
- It answers only when the `Host` header is `127.0.0.1`, `localhost` or
  `[::1]` on its own port, which blocks DNS rebinding.
- `POST` and `DELETE` require an `Origin` from the dashboard itself and a JSON
  body, so another website open in the browser cannot start audits or read
  folders through it.
- The UI loads no external scripts, fonts or images (`default-src 'self'`).
  Site content shown in the UI is always inserted as text.
- API keys stay in the environment of the server. The browser only learns
  whether an engine is available.
- A visibility measurement sends your questions, and the location if you set
  one, to the engines you choose. Nothing else leaves the computer.
- A measurement starts only from a plan the server prepared, and only when the
  request repeats its number of calls (`calls`). It asks exactly what the plan
  shows, never sends more requests than its `maxRequests`, and a plan starts
  one run even if the request arrives twice. Only one runs at a time.
- Audit reports are stored as JSON in `~/.geocheck/history` (last 100 runs). Delete
  them from the dashboard or remove the folder.

## HTTP API

All shapes are TypeScript types in `src/dashboard/contract.ts`.

| Method and path | Answer |
|---|---|
| `POST /api/audits` `{ target, maxPages?, phonePrefix?, pageSpeed? }` | `202 { id }`, or `400` for a bad target or option, `429` when two audits are already running |
| `GET /api/audits/:id/events` | Server-sent events: `progress` (`{ message, phase, t }`), then `done` (`{ id }`) or `error` (`{ error, code }`). Late listeners get the events already sent. |
| `GET /api/audits/:id` | `200 DashboardReport`, `202 { status: "running" }`, `502` when the site did not answer (`code: "unreachable"`, nothing was checked), `404` |
| `GET /api/history` | `200 HistoryEntry[]`, newest first |
| `DELETE /api/history/:id` | `204` |
| `GET /api/visibility/engines` | `200 VisibilityEngineInfo[]`: which engines are available, never their keys |
| `POST /api/visibility/plan` `{ config, engines, runs? }` | `200 VisibilityPlan` with its `id`. Nothing is asked |
| `POST /api/visibility` `{ plan, confirmCalls }` | `202 { id }`, the same id when the plan already started. `400` unless `confirmCalls` equals the plan's `calls` or when the plan is gone, `429` when a measurement is already running |
| `GET /api/visibility/running` | `200 VisibilityRunning`, or `null` |
| `GET /api/visibility/:id/events` | Server-sent events like those of audits, with `VisibilityProgress` |
| `POST /api/visibility/:id/stop` | `202`. No new request starts; those already sent finish and are kept |
| `POST /api/visibility/:id/resume` `{ confirmCalls }` | `202 { id }`. Asks only the missing questions |
| `POST /api/visibility/import` (a `--format json` report) | `201 { id }`, or `200 { id }` when it is already stored |
| `GET /api/visibility/:id` | `200 VisibilityRun`, `202 { status: "running" }`, `502` when no engine answered (`code: "nothing-measured"`), `404` |
| `GET /api/visibility` | `200 VisibilityHistoryEntry[]`, newest first |
| `DELETE /api/visibility/:id` | `204` |

`PAGESPEED_API_KEY` from the environment is used when an audit asks for
PageSpeed.

## Developing the UI

`web/` is plain HTML, CSS and ES modules: no build step. Open
`web/index.html?mock=1` through any static server (for example
`python -m http.server 5590 --directory web`) to run the UI on
`web/fixtures/` without the API.
