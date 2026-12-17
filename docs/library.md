# Library

geocheck is an ES module with TypeScript types and no runtime dependencies.

```bash
npm install @axeeh/geocheck
```

## Audit a site

```ts
import { runAudit, computeDualScore, formatMarkdown, UnreachableError } from "@axeeh/geocheck";

try {
  const result = await runAudit({ url: "https://example.com", maxPages: 50 });
  console.log(result.scores?.seo, result.scores?.geo, result.score.overall);
  console.log(result.issues.filter((i) => i.severity === "high"));

  const { scores, findings } = computeDualScore(result);   // pillars and per-finding impact
  const markdown = formatMarkdown(result);
} catch (e) {
  if (e instanceof UnreachableError) console.error("Nothing was measured:", e.message);
  else throw e;
}
```

`runAudit(options)` takes:

| Option | Default | |
|---|---|---|
| `url` | required | Site, section or dev server to audit |
| `maxPages` | `30` | Pages to parse |
| `maxCheck` | `200` | Sitemap URLs to status-check |
| `phonePrefix` | | Country calling code for local phone numbers, such as `"+1"`; the national trunk prefix is dropped |
| `pageSpeed`, `pageSpeedKey` | | Add PageSpeed Insights mobile scores for the home page |
| `timeoutMs` | `15000` | Per-request timeout |
| `userAgent` | `DEFAULT_USER_AGENT` | User agent sent with every request |
| `fetch` | `globalThis.fetch` | Injected fetch, for tests |
| `onProgress` | | Called with short progress messages |

It resolves to an `AuditResult`, the same object `--format json` writes:

| Field | Contents |
|---|---|
| `site` | Redirects, robots rules per crawler, sitemap, coverage, contacts, AI measures |
| `pages` | Everything measured on each page |
| `issues` | Findings with `id`, `severity`, `category`, `scope`, `message` and `where` |
| `score` | Legacy overall score and per-category scores |
| `scores` | `seo` and `geo` values (`null` when not measured) |
| `comparison` | Present when compared with a baseline |

It throws `UnreachableError` when the home page does not answer, and
`BlockedError` (a subclass) when bot protection hid everything. In both cases
nothing was measured. See [scores.md](scores.md) for how the scores are
computed and [checks.md](checks.md) for every issue id.

## Exports

**Audit**

| Export | |
|---|---|
| `runAudit` | Run an audit |
| `UnreachableError`, `BlockedError` | Nothing could be measured |
| `DEFAULT_USER_AGENT` | The user agent geocheck sends |
| `computeScore`, `SEVERITY_WEIGHT`, `CATEGORY_WEIGHT` | Legacy overall score |
| `computeDualScore` | SEO and GEO scores, pillars, per-finding impact, per-page scores |
| `toDashboardReport` | Turn an `AuditResult` into the dashboard's `DashboardReport` |
| `parsePage`, `normPhone` | HTML reading and phone normalization |
| `parseRobots`, `evaluateRobots`, `BOTS` | robots.txt parsing, verdicts and the crawler list |

**Reports and comparisons**

| Export | |
|---|---|
| `formatText`, `formatMarkdown`, `formatHtml` | Render an `AuditResult` |
| `compareAudits(before, after)` | New, resolved, unchanged and changed findings |
| `readBaseline(json)` | Validate a parsed JSON baseline, older versions included |

**AI visibility**

| Export | |
|---|---|
| `runVisibility` | Ask every question to every engine and summarize |
| `plannedCalls(config, engines, runs)` | Number of calls a run would make |
| `NothingMeasuredError` | No engine answered |
| `readVisibilityConfig`, `normalizeVisibilityConfig`, `resolvePanel`, `computePanelHash` | Config validation and the panel hash |
| `askEngine`, `ENGINES`, `resolveLocationMode` | One engine call, engine metadata and default models, location support |
| `detectCliVersion` | Version of the installed Codex or Claude Code CLI |
| `openVisibilityStore`, `recordFilename`, `VisibilityStoreError` | The resumable `--dir` store |
| `analyzeAnswer`, `matchesBrand`, `normalizeDomain` | Mention, citation and source detection |
| `summarize`, `channelSummaries`, `compareVisibility`, `wilson` | Rates, per-channel summaries, comparisons, Wilson intervals |
| `formatVisibilityText`, `formatVisibilityMarkdown` | Render a `VisibilityReport` |

**Answer labels**

| Export | |
|---|---|
| `labelQueue`, `answerId` | The answers of a report in labelling order, and their ids |
| `createLabels`, `labelTemplate`, `mergeLabels`, `readLabels` | Start, pre-fill, update and validate a labels file |
| `labelAnswers(report, labels, io, options)` | The labelling session behind `geocheck label`, with injected input and output |
| `evaluateLabels(report, labels, { config })` | Precision, recall and disagreements per channel, engine and competitor |
| `formatEvaluationText`, `formatEvaluationMarkdown` | Render a `LabelEvaluation` |

**Logs and referrers**

| Export | |
|---|---|
| `analyzeLogFiles`, `analyzeLogEntries`, `parseLogLine` | Read access logs |
| `formatLogsText`, `formatLogsMarkdown` | Render a `LogReport` |
| `AI_AGENTS`, `AI_REFERRERS`, `classifyUserAgent`, `classifyReferrer` | AI user agents and assistant referrers |
| `ga4SourceRegex` | The regex `geocheck ga4` prints |

Types for the audit, the dashboard contract (`src/dashboard/contract.ts`),
visibility, logs and agents are exported too.

## Run a visibility measurement

```ts
import { readFile } from "node:fs/promises";
import { readVisibilityConfig, runVisibility, formatVisibilityMarkdown } from "@axeeh/geocheck";

const config = readVisibilityConfig(JSON.parse(await readFile("visibility.json", "utf8")));
const report = await runVisibility({
  config,
  engines: [{ id: "openai", apiKey: process.env.OPENAI_API_KEY! }],
  runs: 3,
  dir: "runs/2026-12",
});
console.log(formatVisibilityMarkdown(report));
```

`runVisibility` never retries a billable call on its own (`retries`
defaults to `0`). Pass an `AbortSignal` as `signal` to stop early: no new
request starts, and the requests already sent are waited for and kept. For mixed runs, read `report.summary.byChannel` or
`channelSummaries(report)`, not the pooled `summary.overall`. See
[visibility.md](visibility.md).
