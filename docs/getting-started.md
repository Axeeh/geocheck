# Getting started

This guide takes you from a first audit to a check that runs on its own.
It assumes you have Node.js 20 or later and have installed geocheck:

```bash
npm install -g @axeeh/geocheck
```

Without installing, write `npx @axeeh/geocheck` wherever you see `geocheck`.

## 1. Audit a site

```bash
geocheck example.com
```

The target can be a domain, a full URL or a dev server such as
`http://localhost:3000`, so you can check a site before it goes live. A URL
with a path, like `example.com/shop/`, audits that section.

By default geocheck reads up to 30 pages and checks the status of up to 200
sitemap URLs. Raise the limits for a larger site:

```bash
geocheck example.com --max-pages 100 --max-check 1000
```

## 2. Read the report

Start from the top:

1. **Coverage.** How many pages were read. If a limit was reached, the report
   says it is a sample.
2. **SEO and GEO.** SEO asks whether search engines can find and understand the
   site. GEO asks whether AI answer engines can read it, recognize who is behind
   it and quote it. `Score` is an older combined score, kept for CI thresholds.
3. **Crawlers.** Which ones your robots.txt allows. The label in brackets
   matters: a blocked `[search]` crawler cannot read your pages to answer
   questions in that engine, while blocking a `[training]` crawler is a
   legitimate choice and costs nothing.
4. **Issues**, from `HIGH` to `INFO`. Fix the high ones first. Each line ends
   with the page or file where the problem was seen.

A finding is a measurement, not a verdict. A photo gallery with 40 words may
trigger a "thin content" finding and still be a good page. If you are unsure
why a rule exists, look it up in [Checks](checks.md).

## 3. Decide what to fix

```bash
geocheck serve
```

The [dashboard](dashboard.md) shows the same audit with a reason, a fix and
often a snippet to copy for every finding. Tick a finding as fixed to see how
much the scores would change.

## 4. Check your work

Save a report before you start, then compare after the changes:

```bash
geocheck example.com --format json -o before.json
# ...deploy your fixes...
geocheck example.com --baseline before.json
```

The comparison lists what is new, what is resolved and what could not be
verified this time. Use the same `--max-pages` and `--max-check` in both runs.

## 5. Run it automatically

With GitHub Actions:

```yaml
name: geocheck
on:
  workflow_dispatch:
  schedule:
    - cron: "0 6 * * 1"

jobs:
  audit:
    runs-on: ubuntu-latest
    steps:
      - uses: Axeeh/geocheck@v0
        with:
          url: https://www.example.com
          fail-on: high
```

This runs every Monday and fails when there is a high finding. The report
appears in the job summary. In any other CI system, run the command and use its
[exit code](cli.md#exit-codes):

```bash
npx @axeeh/geocheck https://staging.example.com --fail-on high
```

## 6. Measure whether AI engines mention you

A clean audit means AI engines *can* use your site. To learn whether they *do*,
ask them:

```bash
geocheck visibility --init > visibility.json    # edit: your name, rivals, questions
geocheck visibility visibility.json --dry-run   # how many calls, no cost
geocheck visibility visibility.json --runs 3 --format json -o first.json
```

This step calls paid APIs, or uses your Codex or Claude Code subscription. Read
[AI visibility](visibility.md) before a large run.

## Next

- [CLI reference](cli.md): every command, option and exit code
- [Checks](checks.md) and [Scores](scores.md): what is checked and what it costs
- [Logs and analytics](logs-and-analytics.md): AI crawlers and visitors in your
  own data
- [Library](library.md): the same functions from TypeScript
