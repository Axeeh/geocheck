# CLI reference

```bash
geocheck <url> [options]                     # audit a site
geocheck serve [options]                     # local dashboard
geocheck visibility <config.json> [options]  # ask AI engines your customers' questions
geocheck visibility --init                   # print an example config
geocheck label <report.json> [options]       # say who each saved answer really names
geocheck eval <report.json> [options]        # how often the matching agrees with your labels
geocheck logs <file...> [options]            # AI crawlers and assistant visits in server logs
geocheck ga4                                 # regex and steps for a GA4 channel
```

`geocheck --help` and `geocheck <command> --help` print the same options.

## `geocheck <url>`

The target can be a domain (`example.com`), a full URL
(`https://www.example.com/it/`) or a dev server (`http://localhost:4321`).
A path limits the audit to that section.

| Option | Default | |
|---|---|---|
| `--format <text\|md\|json\|html>` | `text` | Output format |
| `-o, --output <file>` | | Write the report to a file; a short summary still prints |
| `--max-pages <n>` | `30` | Pages to parse |
| `--max-check <n>` | `200` | Sitemap URLs to status-check |
| `--phone-prefix <+cc>` | | Country calling code for local numbers written without `+` (for example `+44` or `+39`). The national trunk prefix is dropped: `0` in most countries (`020 7946 0000` becomes `+442079460000`), `1` for `+1` and `8` for `+7` on 11-digit numbers, `06` for `+36`, `8` or `0` for `+370`, `8 0` or `0` for `+375`. The leading `0` stays for `+39`, `+378`, `+379`, `+225`, `+229` and `+242`, where it is part of the number |
| `--fail-on <level>` | `never` | Exit 1 if an issue at `high`, `medium` or `low` or above exists |
| `--min-score <n>` | | Exit 1 if the overall score (`result.score.overall`) is below `n` |
| `--baseline <file>` | | Compare with a previous `--format json` audit of the same origin |
| `--fail-on-new <level>` | | With `--baseline`, exit 1 for new or escalated findings at `high`, `medium` or `low` or above |
| `--pagespeed` | | Add PageSpeed Insights mobile scores for the home page (reads `PAGESPEED_API_KEY` if set) |
| `--timeout <ms>` | `15000` | Per-request timeout |
| `--quiet` | | No progress messages |
| `-h, --help` | | Show help |
| `-v, --version` | | Show the version |

### Which pages are sampled

Pages are seeded from the sitemap, and internal links are followed too.
Without a usable sitemap, the home page is the seed. With `--max-pages`,
geocheck audits a sample, chosen so it represents the site:

- It stays under the path you asked for: `example.com/it/` audits `/it/` and
  reads the sitemap files for that section first.
- It takes one URL per section and template in turn instead of the first
  entries of the sitemap, so a news site is not judged on its tag pages
  alone.
- It skips query-string variants that declare an already audited page as
  their canonical.
- It follows only internal links that robots.txt lets Googlebot crawl.

Sitemap URL status checks (`--max-check`) are spread the same way. When
either limit is reached, the report says it is a sample, never a complete
crawl.

On `localhost`, geocheck reads the local sitemap and maps its URLs to the dev
server, so a site can be checked before it has a domain. Checks that only
make sense on a real domain (http to https, www and apex) are reported as not
measured.

### Robots rules

The robots.txt parser combines repeated matching groups, supports `*` and
`$`, compares URL paths and queries using the most specific rule, and lets
`Allow` win ties. Site summaries distinguish full blocks from partial
restrictions, and each audited URL is checked against search crawler rules
too. Server errors, rate limits and network failures leave the rules unknown
instead of claiming the file is missing or that crawling is allowed.

### Share a report

```bash
geocheck https://example.com --format html -o report.html
```

The HTML report opens in a browser, offline too. It includes scores,
findings, sampled pages, crawler rules and coverage notes. Findings can be
filtered by severity or category, or searched by page or rule; without
JavaScript they all stay visible. The file loads no external fonts, scripts
or styles, and page content is escaped before embedding. Reports contain the
audited site's URLs and contact details, so review them before sharing.

`--format md` gives the same content as Markdown, and `--format json` the
full `AuditResult` object (see [library.md](library.md)).

### Compare audits

```bash
geocheck https://example.com --format json -o baseline.json
geocheck https://example.com --baseline baseline.json --format html -o changes.html
geocheck https://example.com --baseline baseline.json --fail-on-new high
```

A comparison sorts findings into new, resolved, unchanged and changed, using
stable rule ids and locations. A changed message is not a new finding. The
comparison stays conservative:

- A page that is missing from the new sample, or failed to load, is
  **unverified**, never a confirmed fix.
- Site-wide findings are unverified too when the samples differ or are
  truncated.
- A missing optional measurement (such as PageSpeed) is not a fix.

Both audits must have the same origin. Baselines must be JSON; reports from
version 0.1.0 are accepted.

`--fail-on-new` looks only at new findings and severity increases, so an
existing high finding does not fail it. `--fail-on` and `--min-score` still
apply to the whole current report, independently.

## `geocheck serve`

| Option | Default | |
|---|---|---|
| `--port <n>` | `4747` | Port; `0` picks a free one |
| `--no-open` | | Print the URL without opening the browser |
| `--history-dir <dir>` | `~/.geocheck/history` | Where audits and AI visibility measurements are kept |

See [dashboard.md](dashboard.md).

## `geocheck visibility`

| Option | Default | |
|---|---|---|
| `--init` | | Print an example config to edit |
| `--engines <list>` | every API engine with a key | `openai`, `perplexity`, `gemini`, `anthropic`, `codex`, `claude-code` |
| `--model <engine=id>` | see [visibility.md](visibility.md) | Model for an engine; repeatable |
| `--runs <n>` | `1` | Times each question is asked per engine (use 3 for a baseline) |
| `--concurrency <n>` | `3` for APIs, `1` with a CLI engine | Parallel calls |
| `--timeout <ms>` | `120000` for APIs, `300000` for CLIs | Per-call timeout |
| `--dir <path>` | | Save every answer atomically and resume an interrupted run |
| `--max-calls <n>` | | Stop after at most `n` provider calls, retries and continuations included |
| `--retry-errors` | | With `--dir`, re-run slots stored as `error` or `pending` |
| `--format <text\|md\|json>` | `text` | Output format |
| `-o, --output <file>` | | Write the report to a file |
| `--baseline <file>` | | Compare with a previous `--format json` visibility report |
| `--dry-run` | | Show the plan and the number of calls, call nothing |
| `--quiet` | | No progress messages |

API keys come only from the environment: `OPENAI_API_KEY`,
`PERPLEXITY_API_KEY`, `GEMINI_API_KEY` (or `GOOGLE_API_KEY`),
`ANTHROPIC_API_KEY`. See [visibility.md](visibility.md).

## `geocheck label`

| Option | Default | |
|---|---|---|
| `--labels <file>` | `<report>.labels.json` | Labels file to create or continue |
| `--limit <n>` | | Show at most `n` answers this time |
| `--engines <list>` | every engine in the report | Only the answers of these engines |
| `--template` | | Ask nothing: write every unlabelled answer to the labels file, to fill in with an editor |

## `geocheck eval`

| Option | Default | |
|---|---|---|
| `--labels <file>` | `<report>.labels.json` | Labels to compare with |
| `--config <file>` | | Match the saved answers again with this visibility config |
| `--format <text\|md\|json>` | `text` | Output format |
| `-o, --output <file>` | | Write the result to a file |

Neither command calls an AI engine. See
[visibility.md](visibility.md#checking-the-matching-by-hand).

## `geocheck logs`

| Option | Default | |
|---|---|---|
| `--format <text\|md\|json>` | `text` | Output format |
| `-o, --output <file>` | | Write the report to a file |

Files may be plain or `.gz`; `-` reads stdin.

## `geocheck ga4`

No options. Prints a regex and the steps to create the channel by hand: it
does not connect to Google Analytics.

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Done |
| `1` | An audit threshold was hit (`--fail-on`, `--min-score`, `--fail-on-new`) |
| `2` | Nothing was measured: the site did not answer, bot protection hid everything, no visibility engine answered, or there was no answer to label or compare |
| `3` | Wrong usage |
| `70` | Unexpected internal error |

Without DNS (for example in a sandbox), auditing a real site exits `2` with
`ENOTFOUND`. That is the tool reporting it could not measure, not a verdict
that the site is down.

## GitHub Action

```yaml
- uses: Axeeh/geocheck@v0
  with:
    url: https://staging.example.com
    fail-on: high
```

The action runs `@axeeh/geocheck` through `npx` and writes the Markdown
report to the job summary.

| Input | Default | |
|---|---|---|
| `url` | required | Site to audit |
| `fail-on` | `high` | `high`, `medium`, `low` or `never` |
| `min-score` | | Fail below this overall score (0-100) |
| `max-pages` | `30` | Pages to parse |
| `version` | `0.4.0` | npm version of `@axeeh/geocheck` |

Output: `report`, the path of the Markdown report.
