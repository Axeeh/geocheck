# geocheck

Open source CLI and TypeScript library: audits how findable a website is on
Google and in AI answer engines (technical SEO, local signals, AI readiness).
Generalized from the workspace skill `audit-seo-geo` (`scripts/audit.mjs`).
Public repository, so everything here (code, comments, docs, commit messages)
is in **English**.

Read `README.md` for the user view and `docs/checks.md` for every rule.

## Layout

- `src/fetch.ts`: fetch wrapper (status 0 = no answer) and manual redirect
  chains. `src/html.ts`: regex HTML reading, `parsePage`, `normPhone`.
  `src/robots.ts`: REP groups, per-crawler summaries, and per-URL verdicts.
  `src/sitemap.ts`: sitemaps and indexes. `src/checks.ts`: pure rules, data
  in, issues out. `src/score.ts`: the explainable score. `src/audit.ts`:
  `runAudit`, the only orchestrator. `src/report/`: text and Markdown.
  `src/compare.ts`: baseline validation and conservative audit comparisons.
  `src/report/html.ts`: self-contained browser report with escaped content.
  `src/cli.ts`: argument parsing, baseline/regression gates, and exit codes. `src/index.ts`: public API.
- Dashboard (`geocheck serve`): `src/dashboard/contract.ts` is the data and
  HTTP contract shared by engine, server and UI; read it first.
  `src/dual-score.ts`: the separate SEO and GEO scores (pillars, per-rule
  impact). `src/advice.ts`: per-rule why / how-to-fix / snippet in English and
  Italian. `src/dashboard/report.ts`: `toDashboardReport`. `src/server.ts`:
  loopback-only API, SSE progress, history in `~/.geocheck/history`.
  `src/static-server.ts`: serves a local folder for folder audits.
  `src/target.ts`: URL or folder input. `web/`: the UI, plain HTML/CSS/ES
  modules with no build step and no external assets; `web/?mock=1` runs it on
  `web/fixtures/` without the server. Docs: `docs/dashboard.md`.
- Measuring the outcome (docs: `docs/visibility.md`): `src/ai-agents.ts` is
  the single list of AI user agents (search / user / training) and assistant
  referrers, shared by `logs` and `ga4`. `src/logs.ts`: log parsing and the
  streaming analysis. `src/visibility/`: `config.ts` (validation),
  `engines.ts` (one raw-HTTP adapter per provider, the only network code
  there), `cli-engines.ts` (the `codex` and `claude-code` engines: spawns the
  signed-in CLIs with an allowlisted child env, shell disabled, question on
  stdin, strict completion check, secret redaction and default concurrency 1),
  `analyze.ts` (pure matching, Wilson rates, baseline comparison),
  `run.ts` (orchestrator with retries), `report.ts`. `src/commands.ts`: the
  `visibility`, `logs` and `ga4` subcommands.
- `tests/`: vitest, against an in-memory fake site (`tests/helpers.ts`), plus CLI integration
  tests using a temporary loopback-only HTTP server.
- `action.yml`: composite GitHub Action that runs the published package.

## Commands

```bash
pnpm install                      # virtual store in .pnpm-store.nosync (iCloud)
pnpm run typecheck && pnpm test
pnpm run build && node dist/cli.js https://example.com
pnpm run serve                    # dashboard on http://127.0.0.1:4747
```

The dashboard server must stay loopback-only, keep the Host and Origin checks,
and the UI must keep working offline (CSP `default-src 'self'`). The UI
recomputes scores client-side from `Finding.impact` and pillar weights: any
change to the scoring formula must change both sides and the test that
recomputes it.

Set `npm_config_store_dir="$TMPDIR/pnpm-store"` when the sandbox blocks the
global pnpm store. The Bash sandbox blocks DNS for Node: a real-site run exits
`2` with `ENOTFOUND` there, so run it outside the sandbox. That exit is the
tool working as designed, never "site down".

## Rules

- Zero runtime dependencies. Dev dependencies only.
- Checks stay pure functions; network only in `fetch.ts`, `audit.ts` and
  `visibility/engines.ts`; child processes only in `visibility/cli-engines.ts`.
  Tests never call a paid API or a real agent CLI: inject `fetchImpl`, `ask`
  or `spawnCli`, and the CLI tests strip provider keys from the environment.
- In visibility reports a failed call is "not measured", never "not
  mentioned", and comparisons must not call a change real when it is within
  sampling noise. Provider model ids change often: defaults live only in
  `ENGINES` in `visibility/engines.ts`.
- "Not measured" is never "missing": unreadable robots.txt is `unknown`, a
  home with no answer throws `UnreachableError` (exit 2).
- Search crawlers, training crawlers, and user-triggered fetchers are separate.
  User-fetch restrictions are informational. Never equate crawl blocks with a
  guarantee that a URL cannot appear in search.
- Comparisons must distinguish a confirmed fix from an unmeasured page or rule.
  Preserve stable ids and support older JSON baselines without coverage fields.
- HTML reports are offline artifacts: escape all site-supplied content and use
  no external runtime assets.
- Every rule has a stable id, a row in `docs/checks.md` and a test.
- Never use client sites or client data in tests, fixtures, docs or the
  README: invent `example.com` sites.
- No em dashes in docs or messages.
- This folder is its **own git repository** (ignored by the workspace repo).
  The GitHub remote will be `github.com/Axeeh/geocheck`: create it, push, tag
  or publish to npm only when the maintainer asks.
