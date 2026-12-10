# Dashboard

`geocheck serve` starts a local, interactive dashboard on
`http://127.0.0.1:4747` and opens it in the browser.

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

## Privacy and safety

- The server binds to `127.0.0.1` only.
- It answers only when the `Host` header is `127.0.0.1`, `localhost` or
  `[::1]` on its own port, which blocks DNS rebinding.
- `POST` and `DELETE` require an `Origin` from the dashboard itself and a JSON
  body, so another website open in the browser cannot start audits or read
  folders through it.
- The UI loads no external scripts, fonts or images (`default-src 'self'`).
  Site content shown in the UI is always inserted as text.
- Reports are stored as JSON in `~/.geocheck/history` (last 100 runs). Delete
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

`PAGESPEED_API_KEY` from the environment is used when an audit asks for
PageSpeed.

## Developing the UI

`web/` is plain HTML, CSS and ES modules: no build step. Open
`web/index.html?mock=1` through any static server (for example
`python -m http.server 5590 --directory web`) to run the UI on
`web/fixtures/` without the API.
