# Library

Everything the command line does is also available from TypeScript or JavaScript.
The package is an ES module for Node.js 20 or later, has its own types and needs
no other package at runtime.

```bash
npm install @axeeh/geocheck
```

## Audit a site

```ts
import { runAudit, computeDualScore, formatMarkdown, UnreachableError } from "@axeeh/geocheck";

try {
  const result = await runAudit({ url: "https://example.com", maxPages: 50 });

  console.log(result.scores?.seo, result.scores?.geo);
  console.log(result.issues.filter((issue) => issue.severity === "high"));

  const { scores, findings } = computeDualScore(result); // pillars, and what each finding costs
  const markdown = formatMarkdown(result);
} catch (error) {
  if (error instanceof UnreachableError) console.error("Nothing was measured:", error.message);
  else throw error;
}
```

`runAudit` throws `UnreachableError` when the home page does not answer, and
`BlockedError`, a subclass, when bot protection hid everything. In both cases
nothing was measured, so there is no result to read.

### Options

| Option | Default | |
|---|---|---|
| `url` | required | Site, section or dev server to audit |
| `maxPages` | `30` | Pages to read |
| `maxCheck` | `200` | Sitemap URLs whose status is checked |
| `phonePrefix` | | Country code for local phone numbers, such as `"+1"`. The national trunk prefix is dropped |
| `pageSpeed`, `pageSpeedKey` | | Add PageSpeed Insights mobile scores for the home page |
| `timeoutMs` | `15000` | Time limit for each request |
| `userAgent` | `DEFAULT_USER_AGENT` | User agent of every request |
| `fetch` | `globalThis.fetch` | Your own fetch, for example in tests |
| `onProgress` | | Called with short progress messages |

### The result

`runAudit` returns an `AuditResult`, the same object that `--format json` writes:

| Field | Contents |
|---|---|
| `site` | Redirects, robots.txt rules for each crawler, sitemap, coverage, contacts, AI measures |
| `pages` | Everything measured on each page |
| `issues` | Findings, with `id`, `severity`, `category`, `scope`, `message` and `where` |
| `scores` | The `seo` and `geo` scores, `null` when not measured |
| `score` | The overall score that `--min-score` uses, and one score for each category |
| `comparison` | Only in a comparison with a baseline |

[Checks](checks.md) lists every issue id. [Scores](scores.md) explains the numbers.

## Measure AI visibility

```ts
import { readFile } from "node:fs/promises";
import { readVisibilityConfig, runVisibility, formatVisibilityMarkdown } from "@axeeh/geocheck";

const config = readVisibilityConfig(JSON.parse(await readFile("visibility.json", "utf8")));
const report = await runVisibility({
  config,
  engines: [{ id: "openai", apiKey: process.env.OPENAI_API_KEY! }],
  runs: 3,
  dir: "runs/january",
});

console.log(formatVisibilityMarkdown(report));
```

- Calls can cost money. `plannedCalls(config, engines, runs)` tells you how many a
  run needs, and `runVisibility` never repeats a failed call unless you set
  `retries`.
- Pass an `AbortSignal` as `signal` to stop early. No new request starts, and the
  answers already requested are waited for and kept.
- When a run mixes API engines and CLI agents, read `report.summary.byChannel`
  or `channelSummaries(report)`, not `summary.overall`, which pools them.

[AI visibility](visibility.md) explains the config and the measures.

## All exports

**Audit**

| Export | |
|---|---|
| `runAudit` | Run an audit |
| `UnreachableError`, `BlockedError` | Nothing could be measured |
| `DEFAULT_USER_AGENT` | The user agent geocheck sends |
| `computeScore`, `SEVERITY_WEIGHT`, `CATEGORY_WEIGHT` | Overall score and its weights |
| `computeDualScore` | SEO and GEO scores, pillars, per-finding impact, per-page scores |
| `toDashboardReport` | Turn an `AuditResult` into the dashboard's `DashboardReport` |
| `parsePage`, `normPhone` | Read a page's HTML, and normalize a phone number |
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
| `labelAnswers(report, labels, io, options)` | The session behind `geocheck label`, with your own input and output |
| `evaluateLabels(report, labels, { config })` | Precision, recall and disagreements per channel, engine and competitor |
| `formatEvaluationText`, `formatEvaluationMarkdown` | Render a `LabelEvaluation` |

**Logs and referrers**

| Export | |
|---|---|
| `analyzeLogFiles`, `analyzeLogEntries`, `parseLogLine` | Read access logs |
| `formatLogsText`, `formatLogsMarkdown` | Render a `LogReport` |
| `AI_AGENTS`, `AI_REFERRERS`, `classifyUserAgent`, `classifyReferrer` | AI user agents and assistant referrers |
| `loadIpRanges`, `IP_RANGE_SOURCES` | The IP ranges AI operators publish. Pass the result to `analyzeLogFiles(paths, undefined, { ipRanges })` or `analyzeLogEntries(entries, [], { ipRanges })`. Custom sources must cover each agent at most once |
| `ga4SourceRegex` | The regex `geocheck ga4` prints |

The types of the audit, the dashboard API, AI visibility, logs and agents are
exported too.
