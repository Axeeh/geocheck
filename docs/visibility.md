# AI visibility

An audit tells you whether AI engines *can* read and cite a site. `geocheck
visibility` tells you whether they *do*. It asks them the questions your
customers ask, then counts how often you are named, how often you are cited, and
who appears instead of you.

Measure **before** you change the site, then once a month with the same
questions. Answers vary from one time to the next, so the trend tells you more
than any single result.

> This command is experimental: its options and JSON may still change between
> minor versions.

- [Take the first measurement](#take-the-first-measurement)
- [Choose the engines](#choose-the-engines)
- [Write the questions](#write-the-questions)
- [Read the report](#read-the-report)
- [Compare two months](#compare-two-months)
- [Check the matching by hand](#check-the-matching-by-hand)
- [Stop, resume and limit calls](#stop-resume-and-limit-calls)
- [Reference](#reference)

The same measurement is available without a config file in the
[dashboard](dashboard.md#ai-visibility).

## Take the first measurement

1. Create a config and replace the example with your business, your competitors
   and real customer questions:

   ```bash
   geocheck visibility --init > visibility.json
   ```

2. See the plan. This calls nothing:

   ```bash
   geocheck visibility visibility.json --runs 3 --dry-run
   ```

   Check the number of calls: 30 questions, 4 engines and 3 runs are 360.

3. Run it and keep the JSON report. It is your baseline:

   ```bash
   geocheck visibility visibility.json --runs 3 --dir runs/january --format json -o january.json
   ```

`--runs 3` asks each question three times, because the same question can get
different answers. `--dir` saves each answer as it arrives, so an interrupted run
can continue.

## Choose the engines

| Engine | Asks | Needs |
|---|---|---|
| `openai` | ChatGPT's models through the OpenAI API, with web search | `OPENAI_API_KEY` |
| `perplexity` | The Perplexity Agent API | `PERPLEXITY_API_KEY` |
| `gemini` | Gemini with Google Search grounding | `GEMINI_API_KEY` or `GOOGLE_API_KEY` |
| `anthropic` | Claude through the Anthropic API, with web search | `ANTHROPIC_API_KEY` |
| `codex` | The Codex CLI with live web search | A ChatGPT plan and `codex login` |
| `claude-code` | The Claude Code CLI with web search and page reading | A Claude plan, `claude`, then `/login` |

By default geocheck uses every **API engine** whose key is in the environment.
The provider bills each call, web search included.

The **CLI agents** are used only if you name them:

```bash
geocheck visibility visibility.json --engines codex,claude-code --runs 3 --dir runs/january
```

They cost no extra money but use your subscription's limits: 30 questions, 2
engines and 3 runs are 180 sessions of about half a minute each. When a limit is
reached, geocheck pauses that engine and picks up where it left off the next time
you run the command. Check your provider's terms before running large automated
batches.

**What the answers represent.** API answers are close to what people see in the
apps, not identical: there, history and location also count. CLI answers come
from coding agents with their own instructions. They are good for following a
trend, not for saying what a customer sees. For this reason the two groups are
never added together.

**Models.** CLI agents default to small models (`gpt-6.1-terra` for Codex,
`sonnet` for Claude Code), so a long run stays within the limits. Change a model
with `--model codex=gpt-6-luna` or with `models` in the config, and use
`--model codex=default` to keep the CLI's own setting. For Perplexity the value is
a preset such as `fast`, or a `provider/model` id. `--dry-run` shows the models
that will be used. Keep them the same from month to month, or you will measure the
change of model.

## Write the questions

Use 20 to 50 questions that a real customer would type, in their language, with
the city in the text when it matters. There are three kinds:

| Kind | Example | What it is for |
|---|---|---|
| `discovery` | "best bakery in Riverside" | Do engines suggest you when nobody has named you? This is the result that matters most. geocheck refuses a discovery question that contains your name |
| `brand` | "What do you know about Example Bakery?" | What engines say about you. An answer can name you only to say it knows nothing, so read the text |
| `control` | "largest grocery chain in Oregon" | Questions where you should not appear. If you do, the matching is probably counting something else |

A complete config:

```json
{
  "brand": "Example Bakery",
  "aliases": ["Example Bakery Riverside"],
  "domain": "example.com",
  "domains": ["example.org"],
  "language": "en-US",
  "panelVersion": "1.0",
  "competitors": [
    { "name": "Other Bakery", "domain": "other-bakery.example" },
    { "name": "Corner Bread Co" }
  ],
  "location": { "country": "US", "region": "Oregon", "city": "Riverside", "timezone": "America/Los_Angeles" },
  "prompts": [
    { "id": "d1", "text": "best bakery in Riverside", "kind": "discovery" },
    { "id": "b1", "text": "What do you know about Example Bakery?", "kind": "brand" },
    { "id": "c1", "text": "largest grocery chain in Oregon", "kind": "control" }
  ]
}
```

| Field | |
|---|---|
| `brand`, `aliases` | Your name, and the other names people use for you |
| `domain`, `domains` | Your main domain, and any others |
| `prompts` | The questions, all as plain text or all as `{ id, text, kind }` |
| `competitors` | The businesses you lose customers to. With a `domain` or `domains`, their citations are counted too |
| `language` | Optional language tag, such as `it-IT` or `ja-JP`. It helps find word boundaries |
| `location` | Optional approximate location of the customer |
| `models` | Optional model for each engine |
| `panelVersion` | Optional label of your own for this set of questions |

**Location.** OpenAI and Anthropic accept `country`, `region`, `city` and
`timezone`, which must be a name such as `Europe/Rome`. Perplexity accepts the
first three. Gemini and the CLI agents accept none, so keep the city in the
question too. Without a location, OpenAI may search as if from the United States,
and the report says so.

## Read the report

```
             Mentioned         Cited             In sources  Position  Share of voice
All engines  67% (49%-81%)     50% (33%-67%)     50%         1         33%
ChatGPT      67% (42%-85%)     100% (80%-100%)   100%        1         33%
Gemini       67% (42%-85%)     0% (0%-20%)       0%          1         33%
```

| Measure | Meaning |
|---|---|
| **Mentioned** | The answer names your brand, an alias or your domain |
| **Cited** | The answer links to your site as a source. A link that only repeats a URL from the question does not count |
| **In sources** | The engine consulted a page of yours, cited or not. High here and low in Cited often means that you are found but hard to quote |
| **Position** | Your place among the brands in your config, in the order the answer names them. Brands you did not list are not ranked |
| **Share of voice** | Your mentions, out of all mentions of you and your listed competitors |

The report also lists the **sites engines cite most**: directories, review sites,
local press. Being listed there is often easier than outranking them.

The JSON report keeps the full text and the sources of every answer, so you can
always check where a number comes from.

**How sure are these numbers?** The range in brackets is a 95% interval. Six
mentions in ten answers means "somewhere between 31% and 83%". A second table,
the question bootstrap, shows how much the rates depend on which questions you
chose. If the ranges are wide, add different questions rather than more runs of
the same ones.

**Kinds of question.** When the config has more than one kind, each gets its own
rates. Use the `discovery` row to judge whether you are being recommended.

## Compare two months

Run the same questions again, with the earlier report as a baseline:

```bash
geocheck visibility visibility.json --runs 3 --dir runs/february --baseline january.json --format json -o february.json
```

A change is called real only when a two-proportion test at 95% supports it and
both sides have at least 10 answers. Otherwise it is marked *within noise*. The
report also lists the questions where you gained or lost a mention.

Two runs ask the same thing when their `panelHash` matches. It covers the brand,
domains, competitors, language, location and questions. Models are not part of
it.

## Check the matching by hand

geocheck finds names by comparing text, and text can mislead: a brand called
"Linear" also matches "linear regression". To know how far to trust the rates,
label some answers yourself and compare. Neither command calls an AI engine.

```bash
geocheck label january.json    # who does each answer really name?
geocheck eval january.json     # how often did the matching agree?
```

**Labelling.** `label` shows one answer at a time and asks about you and your
competitors:

| Key | |
|---|---|
| `y` / `n` | Yes, it names them / no, it does not |
| `u` | Unsure |
| `s` | Skip this answer for now |
| `b` | Go back to the previous answer |
| `q` | Stop. Your labels are already saved |

The verdict of the matching is not shown, so it cannot influence you. Answers come
in a fixed shuffled order, so the ones you label first are a fair sample of the
rest. Use `u` for the hard ones instead of skipping them, or the sample becomes
too easy. Labels are saved to `january.labels.json` after every answer. To
work in an editor, `--template` writes every answer with empty labels.

**The result.** `eval` reports, for each group of engines and for each competitor:

| | |
|---|---|
| **Precision** | Of the answers counted as naming you, how many really do. When it is low, something else is being counted |
| **Recall** | Of the answers that really name you, how many were counted. When it is low, an alias or a spelling is missing |
| **Named (matching)**, **Named (labels)** | The mention rate, as counted and as labelled |
| **Where they differ** | Every mistake, with the text around the name |

Answers marked unsure are left out of your rates, and the result says how many
there were. Ten labels say little. Aim for 50 or more, from different questions.

**Trying a fix.** Edit the names in a copy of the config, and match the same
answers again before paying for new ones:

```bash
geocheck eval january.json --config visibility-v2.json
```

This is for other names of the same business, so the domain must be the same. A
competitor is compared only if its name is still the one you labelled.

A labels file can hold answers from several reports about the same brand and
domain. `eval` uses those that belong to the report you pass.

## Stop, resume and limit calls

With `--dir`, every answer is saved as it arrives. Run the same command again to
continue:

```bash
geocheck visibility visibility.json --runs 3 --dir runs/january --max-calls 20
geocheck visibility visibility.json --runs 3 --dir runs/january
geocheck visibility visibility.json --runs 3 --dir runs/january --retry-errors
```

`--max-calls` limits every provider request in that invocation, including the
extra ones Anthropic may need to finish a long answer. geocheck never repeats a
failed call on its own, because it may have been billed. What happens next
depends on how the call ended:

| State | Meaning | Next time |
|---|---|---|
| `completed` | The answer is saved | Skipped |
| `rate_limited` | The provider refused because of a limit | Asked again |
| `error` | The call failed | Skipped, unless you use `--retry-errors` |
| `pending` | geocheck stopped during the call, which may have been billed | Skipped, unless you use `--retry-errors` |

The folder has a `.lock` file while a run is writing to it. If geocheck crashed
and left it behind, check that the process id in the file is no longer running
before you delete it.

## Reference

### Failed calls

A failed, limited or pending call is **not measured**. It is never counted as "not
mentioned": it stays out of every rate and is reported apart. If no engine
answers, the command exits with code `2` and writes no report.

### API engines and CLI agents in the JSON

| Field | |
|---|---|
| `summary.byChannel` | Rates, competitors and most cited sites, one entry for `api` and one for `cli` |
| `summary.byKind` | Rates by kind of question, in each channel |
| `summary.mixedChannels` | `true` when the run has both channels |
| `summary.overall`, `summary.competitors`, `summary.topDomains` | All engines pooled, kept for older scripts. In a mixed run use `byChannel` |
| `comparison.byChannel` | Questions gained and lost in each channel, when either run is mixed or the channels differ |

A channel is compared only when both runs used the same engines in it. Otherwise
the report says why there is no comparison. Reports written before version 0.3.0
can still be used as a baseline.

### Intervals

- The main table uses **Wilson intervals**, which treat answers as independent.
  Repeated answers to the same question tend to agree, so the real uncertainty is
  somewhat larger.
- The **question bootstrap** draws questions 10,000 times with replacement, each
  with all its answers, and reports the range that holds 95% of the resulting
  rates. The seed is fixed, so the result can be reproduced. It needs at least two
  measured questions, and a few questions give an unstable range. In the JSON it
  is `metrics.questionBootstrap`.

### How names are matched

- In scripts that use spaces, a name must be a whole word. The boundaries follow
  `language`.
- In scripts without spaces, such as Chinese, Japanese and Thai, a name can appear
  anywhere in the text.
- Accents are ignored in Latin scripts, including the Turkish `ı` and `İ`. In
  other scripts the marks matter, because they change the word.
- Prefixes attached to a word in Arabic and Hebrew are not removed. Add the common
  forms to `aliases`.
- International domains match in both forms, such as `bäckerei-müller.example` and
  its `xn--` version.

### How CLI agents are isolated

- Each call runs in a new empty folder, which is deleted afterwards.
- Codex runs in a read-only sandbox with its shell tool disabled. Claude Code runs
  in safe mode, with only web search and page reading enabled, and without your
  `CLAUDE.md`, plugins, hooks or MCP servers.
- The process gets a short list of environment variables. API keys and tokens are
  not among them.
- The question is sent on standard input, never on a command line.
- An answer from a process that failed, timed out or stopped early is rejected.
  Common credential patterns are removed from every answer.
- Calls run one at a time unless you raise `--concurrency`.

## See also

- [Logs and analytics](logs-and-analytics.md): AI crawlers in your server logs,
  and visits from AI assistants in GA4.
- [CLI reference](cli.md#geocheck-visibility): every option.
