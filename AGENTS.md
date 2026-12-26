# geocheck

Open source CLI and TypeScript library that audits how findable a website is on
Google and in AI answer engines (technical SEO, local signals, AI readiness),
and measures the outcome (AI visibility, crawler logs, GA4 channel regex and
setup steps). Public repo `github.com/Axeeh/geocheck`, published on npm as
`@axeeh/geocheck` (binary: `geocheck`). Code, comments, docs and commit
messages are in English.

User docs: `README.md` (overview and quick start, links to the rest),
`docs/getting-started.md` (first audit to first measurement), `docs/cli.md` (every command, option, exit code, GitHub Action),
`docs/checks.md` (every rule), `docs/scores.md` (overall, SEO and GEO
formulas, pillar and rule weights), `docs/dashboard.md`, `docs/visibility.md`
(AI visibility, labels), `docs/logs-and-analytics.md` (logs, GA4),
`docs/library.md` (TypeScript API). Screenshots in `docs/images/` show only
`web/fixtures/` data and stay out of the npm package. HTML report
design tokens: `DESIGN.md`. Keep facts in one place: the README summarizes and
links, it does not repeat option tables or formulas.

## Layout

- **Audit core**: `src/fetch.ts` (fetch wrapper, status 0 = no answer, manual
  redirects), `html.ts` (regex HTML reading, `parsePage`, `normPhone`),
  `robots.ts` (REP groups, per-crawler and per-URL verdicts), `sitemap.ts`,
  `hreflang.ts` (language versions: parsing and pure rules), `checks.ts` (pure
  rules), `score.ts` (explainable score), `audit.ts`
  (`runAudit`, the only orchestrator), `compare.ts` (baselines, comparisons),
  `types.ts`, `index.ts` (public API).
- **Reports**: `src/report/` (`text.ts`, `markdown.ts`, `html.ts` offline
  report, `comparison.ts`, `labels.ts`).
- **CLI**: `src/cli.ts` (args, baseline and regression gates, exit codes,
  `serve`); `src/commands.ts` (`visibility`, `label`, `eval`, `logs`, `ga4`
  subcommands).
- **Dashboard** (`geocheck serve`): read `src/dashboard/contract.ts` first (data
  and HTTP contract). `dashboard/report.ts`, `dual-score.ts` (SEO and GEO
  scores), `advice.ts` (per-rule advice, English and Italian), `server.ts`
  (loopback API, SSE, history in `~/.geocheck/history`), `static-server.ts`,
  `target.ts` (URL or folder). AI visibility section: `dashboard/visibility.ts`
  (API and storage in `~/.geocheck/history/visibility`, never pruned; calls
  confirmed by number), `visibility-view.ts` (pure report view), `http.ts`
  (shared JSON and SSE helpers). `web/`: plain HTML/CSS/ES modules, no build
  step; `web/?mock=1` runs on `web/fixtures/`.
- **Outcome**: `src/ai-agents.ts` (list of AI user agents and assistant
  referrers used by `logs` and `ga4`; `robots.ts` keeps its own crawler list),
  `logs.ts`, `ip-ranges.ts` (published crawler IP lists for `logs --verify-ips`),
  `src/visibility/`: `config.ts` (typed panels, `panelHash`,
  anti-leak), `types.ts`, `errors.ts` (`EngineError` with `retryable`, `code`,
  `partialBilling`), `engines.ts` (raw-HTTP API adapters, `ENGINES`,
  `resolveLocationMode`), `cli-engines.ts` (`codex`, `claude-code`,
  `detectCliVersion`), `bootstrap.ts` (question-cluster percentile intervals),
  `analyze.ts` (Unicode/IDN matching, Wilson rates,
  `channelSummaries`, comparisons), `store.ts` (atomic resumable `--dir` store, `.lock`,
  `manifest.json`), `run.ts` (orchestrator, `--max-calls`, resume, `signal`),
  `ready.ts` (can this machine ask an engine),
  `report.ts`, `labels.ts` (manual labels, `evaluateLabels`; the labelling
  session must never reveal the matching's verdict), `label-report.ts`.
- **Tests**: `tests/` (vitest, in-memory fake site in `tests/helpers.ts`, CLI
  tests on a temporary loopback server).
- **CI and release**: `action.yml` (composite Action running the npm package),
  `.github/workflows/ci.yml` (push to `main` and PRs: typecheck, test, build
  and `node dist/cli.js --help` on Node 20/22/24),
  `.github/workflows/publish.yml` (see Release).
- **Docs**: `README.md`, `docs/*.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`,
  `DESIGN.md`. The `docs/` pages ship in the npm package.

## Commands

```bash
pnpm install
pnpm run typecheck && pnpm test
pnpm run build && node dist/cli.js https://example.com
pnpm run serve                    # dashboard on http://127.0.0.1:4747
```

`.npmrc` sets pnpm's `virtual-store-dir` to `.pnpm-store.nosync`; leave it.
If a sandbox blocks the global pnpm store, set `npm_config_store_dir` to a
temp folder. Without DNS, a real-site run exits `2` with `ENOTFOUND`: the tool
working as designed, never "site down".

## Release

- `publish.yml` runs on any pushed `v*.*.*` tag: checks the tag matches the
  `package.json` version, runs typecheck, tests and build, then publishes via
  tokenless npm OIDC Trusted Publishing with provenance.
- **Never** create or push tags (`v*.*.*` or the floating Action tag `v0`),
  push to `origin`, or run `npm publish` unless the maintainer explicitly asks.
- A version bump keeps `package.json`, the `version` default in `action.yml`,
  the Action table in `docs/cli.md` and `CHANGELOG.md` in sync.

## Rules

- Zero runtime dependencies. Dev dependencies only.
- Checks stay pure: network only in `fetch.ts`, `audit.ts`,
  `ip-ranges.ts` and `visibility/engines.ts`. Agent CLI subprocesses only in
  `visibility/cli-engines.ts` (`cli.ts` spawns only the OS browser opener in
  `openBrowser`).
- Tests never call a paid API or a real agent CLI: inject `fetchImpl`, `ask`
  or `spawnCli`; subcommand CLI tests (`tests/commands.test.ts`) strip provider
  keys from the environment.
- **Global-first** (rule for new and updated code): do not assume Latin-only
  text, ASCII domains, Italian phone rules or European locales. Prefer Node
  built-ins (`Intl.Segmenter`, `Intl.DateTimeFormat`, `domainToASCII`) and
  cover non-Latin scripts and IDNs in tests. (Visibility matching and IDNs are
  globalized; `html.ts` and `checks.ts` still have site-audit limits being
  phased out.)
- "Not measured" is never "missing" or "not mentioned": unreadable robots.txt
  is `unknown`, an unreachable home throws `UnreachableError` (exit 2), a
  failed visibility call is not measured, a crawler IP that cannot be checked is
  `unverified`. IP list addresses come from the operator's own documentation.
- Search crawlers, training crawlers and user-triggered fetchers are separate.
  User-fetch restrictions are informational; a crawl block never guarantees a
  URL cannot appear in search.
- Comparisons are conservative: a confirmed fix is not an unmeasured page or
  rule, and a change within sampling noise is not real. Keep stable ids and
  accept older JSON baselines without coverage fields.
- Model defaults live only in `ENGINES` in `visibility/engines.ts`; when they
  change, update the examples in `src/commands.ts` help and
  `docs/visibility.md`.
- **CLI engines** (`cli-engines.ts`): allowlisted child environment (never
  forward host secrets), shell and file tools disabled where supported,
  credential patterns redacted from responses, incomplete or non-zero runs
  rejected, concurrency 1 by default.
- **Channel honesty**: keep CLI coding-agent measurements separate from API
  engine measurements in reports, comparisons and aggregates (`summary.overall`
  stays pooled only for compatibility; reports and comparisons use
  `byChannel`), and do not add blind auto-retries on billable API calls whose
  outcome is uncertain (`runVisibility` defaults to `retries = 0`, and
  `pending` slots require `--retry-errors`).
- HTML reports are offline artifacts: escape all site-supplied content, no
  external runtime assets.
- Dashboard and scoring: loopback only, keep the Host and Origin checks, UI
  works offline (CSP `default-src 'self'`). CLI `--min-score` checks legacy
  `result.score.overall`, while the dashboard displays separate SEO and GEO
  scores (`dual-score.ts`) and recomputes them client-side from
  `Finding.impact` and pillar weights: a scoring change updates `dual-score.ts`,
  `web/score.js`, the recompute test in `tests/report-dashboard.test.ts` and
  `docs/scores.md` together.
- Every new or changed rule needs a stable id, a row in `docs/checks.md`, a
  row in the weights table of `docs/scores.md` (from `RULE_IMPACT`), bilingual
  advice in `src/advice.ts` (enforced by tests) and a test.
- A new CLI option goes in the help text and in `docs/cli.md`; a new public
  export goes in `docs/library.md`; a new file under `docs/` goes in the
  `files` list of `package.json`.
- Tests, fixtures, docs and README use only synthetic data and reserved domains
  (`example.com`, `.example`).
- No em dashes in docs or user-facing messages.
