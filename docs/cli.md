# CLI reference

| Command | What it does |
|---|---|
| [`geocheck <url>`](#geocheck-url) | Audit a site |
| [`geocheck serve`](#geocheck-serve) | Open the local dashboard |
| [`geocheck visibility`](#geocheck-visibility) | Ask AI engines your customers' questions |
| [`geocheck label`](#geocheck-label) | Say who each saved answer really names |
| [`geocheck eval`](#geocheck-eval) | Compare the matching with your labels |
| [`geocheck logs`](#geocheck-logs) | Find AI crawlers and assistant visits in server logs |
| [`geocheck ga4`](#geocheck-ga4) | Print the setup for a GA4 channel |

`geocheck --help` and `geocheck <command> --help` print the options in the
terminal. `geocheck --version` prints the version.

## `geocheck <url>`

```bash
geocheck example.com
geocheck https://www.example.com/shop/ --max-pages 100
geocheck http://localhost:3000
```

The target is a domain, a full URL or a dev server. A path limits the audit to
that section. To audit a folder on disk, use the [dashboard](dashboard.md).

**What to audit**

| Option | Default | |
|---|---|---|
| `--max-pages <n>` | `30` | Pages to read |
| `--max-check <n>` | `200` | Sitemap URLs whose status is checked |
| `--phone-prefix <+cc>` | | Country code for local phone numbers written without `+`, such as `+44` or `+39`. The national trunk prefix is dropped: `0` in most countries (`020 7946 0000` becomes `+442079460000`), `1` for `+1` and `8` for `+7` on 11-digit numbers, `06` for `+36`, `8` or `0` for `+370`, `8 0` or `0` for `+375`. The leading `0` stays for `+39`, `+378`, `+379`, `+225`, `+229` and `+242`, where it is part of the number |
| `--pagespeed` | | Add PageSpeed Insights mobile scores for the home page. Reads `PAGESPEED_API_KEY` if set |
| `--timeout <ms>` | `15000` | Time limit for each request |

**Output**

| Option | Default | |
|---|---|---|
| `--format <text\|md\|json\|html>` | `text` | Report format |
| `-o, --output <file>` | | Write the report to a file. A short summary is still printed |
| `--quiet` | | No progress messages |

**Comparing and failing**

| Option | Default | |
|---|---|---|
| `--fail-on <level>` | `never` | Exit `1` if there is a finding at `high`, `medium` or `low`, or above |
| `--min-score <n>` | | Exit `1` if the overall score is below `n` (0 to 100) |
| `--baseline <file>` | | Compare with an earlier JSON report of the same origin |
| `--fail-on-new <level>` | | With `--baseline`, exit `1` only for new or worsened findings at this level or above |

### Output formats

| Format | Good for |
|---|---|
| `text` | Reading in the terminal. Lists up to 15 findings |
| `md` | Issues, pull requests, notes |
| `json` | Baselines and scripts: the full `AuditResult` described in [Library](library.md#the-result) |
| `html` | Sending to someone. One file that works offline, with filters and search |

The HTML report loads no external fonts, scripts or styles, and text from the
audited site is escaped. It contains the site's URLs and contact details, so
read it before you share it.

### Which pages are sampled

geocheck starts from the sitemap, or from the home page when there is none, and
also follows internal links. When a site has more pages than `--max-pages`, it
picks a sample that represents the site:

- It stays under the path you asked for, and reads the sitemaps of that section
  first.
- It takes pages from each section and template in turn, so a news site is not
  judged on its tag pages.
- It skips query-string variants that name an already audited page as their
  canonical.
- It follows only links that robots.txt lets Googlebot crawl.

Status checks (`--max-check`) are spread the same way. When a limit is reached,
the report says that it is a sample.

On `localhost`, sitemap URLs are mapped to the dev server. Checks that need a
real domain, such as the redirect from `http` to `https`, are reported as not
measured.

### How robots.txt is read

geocheck follows [RFC 9309](https://www.rfc-editor.org/rfc/rfc9309.html):
repeated groups are merged, `*` and `$` are supported, the most specific rule
wins and `Allow` wins a tie. Each audited URL is checked against the rules for
search crawlers. If the file cannot be read, the rules are unknown: geocheck does
not assume that crawling is allowed or that the file is missing.

### Comparing two audits

```bash
geocheck example.com --format json -o before.json
geocheck example.com --baseline before.json
geocheck example.com --baseline before.json --fail-on-new high
```

Findings are sorted into new, resolved, changed and unchanged. The comparison is
careful about what it calls resolved:

- A page that is not in the new sample, or failed to load, is **unverified**.
- Site-wide findings are unverified when the two samples differ or were cut
  short.
- An optional measurement that is missing this time, such as PageSpeed, is not a
  fix.

Both audits must be of the same origin. `--fail-on` and `--min-score` still look
at the whole current report, so use `--fail-on-new` alone to accept the problems
you already know about.

## `geocheck serve`

```bash
geocheck serve
geocheck serve --port 0 --no-open
```

| Option | Default | |
|---|---|---|
| `--port <n>` | `4747` | Port. `0` picks a free one |
| `--no-open` | | Print the address without opening a browser |
| `--history-dir <dir>` | `~/.geocheck/history` | Where audits and AI visibility measurements are kept |

See [Dashboard](dashboard.md).

## `geocheck visibility`

```bash
geocheck visibility --init > visibility.json
geocheck visibility visibility.json --dry-run
geocheck visibility visibility.json --runs 3 --dir runs/january --format json -o january.json
```

| Option | Default | |
|---|---|---|
| `--init` | | Print an example config |
| `--dry-run` | | Show the plan and the number of calls, and call nothing |
| `--engines <list>` | every API engine with a key | Any of `openai`, `perplexity`, `gemini`, `anthropic`, `codex`, `claude-code`, separated by commas |
| `--model <engine=id>` | [see the guide](visibility.md#choose-the-engines) | Model for one engine. Repeatable |
| `--runs <n>` | `1` | Times each question is asked to each engine |
| `--dir <path>` | | Save every answer as it arrives, and resume an interrupted run |
| `--max-calls <n>` | | Stop after `n` provider calls |
| `--retry-errors` | | With `--dir`, ask again the questions that failed or were left `pending` |
| `--concurrency <n>` | `3`, or `1` with a CLI engine | Calls in parallel |
| `--timeout <ms>` | `120000`, or `300000` for CLI engines | Time limit for each call |
| `--baseline <file>` | | Compare with an earlier JSON report |
| `--format <text\|md\|json>` | `text` | Report format |
| `-o, --output <file>` | | Write the report to a file |
| `--quiet` | | No progress messages |

API keys come only from the environment: `OPENAI_API_KEY`, `PERPLEXITY_API_KEY`,
`GEMINI_API_KEY` (or `GOOGLE_API_KEY`) and `ANTHROPIC_API_KEY`.

See [AI visibility](visibility.md).

## `geocheck label`

```bash
geocheck label january.json
geocheck label january.json --limit 20
```

| Option | Default | |
|---|---|---|
| `--labels <file>` | `<report>.labels.json` | Labels file to create or continue |
| `--limit <n>` | | Show at most `n` answers this time |
| `--engines <list>` | every engine in the report | Only the answers of these engines |
| `--template` | | Ask nothing. Write every unlabelled answer to the labels file, to fill in with an editor |

No AI engine is called. See
[Check the matching by hand](visibility.md#check-the-matching-by-hand).

## `geocheck eval`

```bash
geocheck eval january.json
geocheck eval january.json --config new-aliases.json
```

| Option | Default | |
|---|---|---|
| `--labels <file>` | `<report>.labels.json` | Labels to compare with |
| `--config <file>` | | Match the saved answers again with this config |
| `--format <text\|md\|json>` | `text` | Output format |
| `-o, --output <file>` | | Write the result to a file |

No AI engine is called.

## `geocheck logs`

```bash
geocheck logs access.log access.log.1.gz
```

| Option | Default | |
|---|---|---|
| `--verify-ips` | off | Check each crawler's IP address against the [ranges its operator publishes](logs-and-analytics.md#check-the-ip-addresses) |
| `--format <text\|md\|json>` | `text` | Output format |
| `-o, --output <file>` | | Write the report to a file |

Files can be plain or `.gz`, and `-` reads standard input. See
[Logs and analytics](logs-and-analytics.md#server-logs).

## `geocheck ga4`

No options. Prints a regular expression and the steps to create the channel. It
does not connect to Google Analytics. See
[Logs and analytics](logs-and-analytics.md#google-analytics-4).

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Done |
| `1` | A limit you set was crossed: `--fail-on`, `--min-score` or `--fail-on-new` |
| `2` | Nothing was measured: the site did not answer, bot protection hid everything, no AI engine answered, or there was no answer to label or compare |
| `3` | Wrong usage, or a file that cannot be read or saved |
| `70` | Unexpected error in geocheck. Please [report it](https://github.com/Axeeh/geocheck/issues) |

Code `2` is not a verdict on the site. A sandbox without DNS, for example, exits
`2` with `ENOTFOUND`.

## GitHub Action

```yaml
- uses: Axeeh/geocheck@v0
  with:
    url: https://staging.example.com
    fail-on: high
```

The action runs the npm package and adds the report to the job summary.

| Input | Default | |
|---|---|---|
| `url` | required | Site to audit |
| `fail-on` | `high` | `high`, `medium`, `low` or `never` |
| `min-score` | | Fail below this overall score (0 to 100) |
| `max-pages` | `30` | Pages to read |
| `version` | `0.4.1` | Version of `@axeeh/geocheck` to run |

| Output | |
|---|---|
| `report` | Path of the Markdown report |

`v0` follows the latest 0.x release. To pin one version, use its tag, for example
`Axeeh/geocheck@v0.4.1`.
