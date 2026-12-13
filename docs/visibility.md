# Measuring AI visibility

`geocheck <url>` tells you whether a site is *ready* to be read and cited by
AI answer engines. It cannot tell you whether that is *happening*. These
three commands measure the outcome, from the most direct signal to the most
indirect one:

| Command | Answers | Needs |
|---|---|---|
| `geocheck visibility` | When customers ask, do ChatGPT, Perplexity, Gemini and Claude name you, cite you, or someone else? | API keys (billed per call), or the Codex and Claude Code CLIs on your subscription |
| `geocheck logs` | Do AI crawlers reach the site, which pages do live answers read, and how many people arrive from an assistant? | Server access logs |
| `geocheck ga4` | A GA4 channel that groups visits from AI assistants, so you can see their leads | A GA4 property |

Take a measurement **before** changing the site, then repeat it monthly with
the same questions. One snapshot says little: answers vary between runs, and
the trend is what counts.

## `geocheck visibility` (experimental)

```bash
geocheck visibility --init > visibility.json   # example config: edit it
geocheck visibility visibility.json --runs 3 --dry-run
geocheck visibility visibility.json --runs 3 --dir runs/2026-12 --format json -o 2026-12.json
geocheck visibility visibility.json --runs 3 --dir runs/2027-01 --baseline 2026-12.json
```

1. `--init` prints a five-question example with a plain list of prompts.
   Replace it with your brand, competitors and real customer questions.
2. `--dry-run` prints the plan, the panel hash, the location mode and the
   number of calls, and calls nothing. 30 questions, 4 engines and 3 runs
   are 360 calls.
3. The first real run is your baseline. Keep its JSON report.
4. Next month, run the same panel with `--baseline` to see what changed and
   whether the change is larger than sampling noise.

All options: [cli.md](cli.md#geocheck-visibility). Prefer a page to a config
file? `geocheck serve` has the same measurement under
[AI visibility](dashboard.md#ai-visibility), with the trend over time.

### Engines

| Engine | Channel | Asks | Needs |
|---|---|---|---|
| `openai` | API | ChatGPT through the OpenAI API, web search on | `OPENAI_API_KEY` |
| `perplexity` | API | Perplexity Agent API | `PERPLEXITY_API_KEY` |
| `gemini` | API | Gemini with Google Search grounding | `GEMINI_API_KEY` or `GOOGLE_API_KEY` |
| `anthropic` | API | Claude through the Anthropic API, web search on | `ANTHROPIC_API_KEY` |
| `codex` | CLI | `codex exec` with live web search | your ChatGPT plan (`codex login`) |
| `claude-code` | CLI | `claude -p` with only WebSearch and WebFetch | your Claude plan (`claude`, then `/login`) |

By default every API engine whose key is in the environment is used. Keys
are read only from the environment, never from the config, and every API
call is billed by its provider, web search included. The CLI engines are
never picked by default: name them in `--engines`.

Default models are in `ENGINES` in `src/visibility/engines.ts`. Override
them with `--model <engine>=<id>` or `models` in the config. For Perplexity
the value is an effort preset (`fast`) or a `provider/model` id. Keep the
same models from one month to the next, or the comparison measures the model
change.

API answers come from the providers' APIs with web search on and no system
prompt. They are close to, not identical with, what the consumer apps show a
signed-in person, whose history and location also change the answer.

### The config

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
    { "id": "c1", "text": "largest grocery chain in Oregon", "kind": "control" },
    { "id": "b1", "text": "What do you know about Example Bakery?", "kind": "brand" }
  ],
  "models": { "openai": "<model id>" }
}
```

| Field | |
|---|---|
| `brand`, `aliases` | Your name and the other names people use for you |
| `domain`, `domains` | Your primary domain and any extra ones (regional ccTLDs, for example) |
| `language` | Optional BCP-47 tag (`en-US`, `it-IT`, `ja-JP`, `hi-IN`, `tr-TR`, `ar`) for word boundaries |
| `competitors` | The businesses you lose customers to. With a `domain` (or `domains`), their citations are counted too |
| `location` | Approximate location sent to the engines that support one |
| `prompts` | The questions |
| `panelVersion` | Optional human label for a frozen panel |
| `models` | Optional model per engine |

**Prompts.** Use 20 to 50 questions a real customer would type, in their
language, with the city in the text. A panel is either a plain `string[]` or
typed objects `{ id, text, kind }`, not a mix of both:

- `discovery`: questions that do not name you ("best bakery in
  Riverside"). geocheck rejects a discovery prompt that contains your brand,
  an alias or a domain, so you do not measure recall by accident.
- `control`: questions where you would not expect to appear (a neighbouring
  category, for example). A mention there points to a false match or a
  surprise worth reading.
- `brand`: questions that name you, to see what engines say about you.

**Panel hash.** Every panel gets a canonical SHA-256 `panelHash` over
`brand`, `aliases`, `domain`/`domains`, `competitors`, `language`,
`location` and the prompts (`models` and `panelVersion` are left out). Two
reports with the same hash asked the same questions about the same brand.

**Location.** OpenAI and Anthropic accept any of `country`, `region`,
`city` and `timezone`; Perplexity accepts `country`, `region` and `city`.
`timezone` must be a named IANA zone such as `Europe/Rome`; numeric offsets
like `+02:00` are rejected. Gemini and the CLI engines have no location
setting, so keep the city in the question. Without `location`, OpenAI web
search may default to the US, and the report says so in its engine notes.

### What is measured

For every answer:

| Measure | Meaning |
|---|---|
| **Mentioned** | The brand, an alias or a brand domain appears in the answer text. |
| **Cited** | The answer links a page on one of your domains (or subdomains) as a source. A link that only repeats a URL or domain written in the question is an echo, not a citation (another page of the same site still counts). |
| **In sources** | A page on one of your domains was among the pages the engine consulted, cited or not. Often in sources but rarely cited usually means the content is found but not quotable. For the CLI engines, whose citations are links read from the answer text, only pages the agent actually fetched or found in a search count here. |
| **Position** | Among the brands the answer names that are declared in your config (you and your competitors), where you appear: 1 is first. Other brands are not ranked. |
| **Share of voice** | Your mentions divided by all mentions of you and your declared competitors. |

The report also lists the sites the engines cite most and a per-question
table. The JSON report keeps every answer's full text and sources, so a
number can always be traced back to what the engine said.

### Reading the results

```
             Mentioned         Cited             In sources  Position  Share of voice
All engines  67% (49%-81%)     50% (33%-67%)     50%         1         33%
ChatGPT      67% (42%-85%)     100% (80%-100%)   100%        1         33%
Gemini       67% (42%-85%)     0% (0%-20%)       0%          1         33%
```

**Wilson intervals.** The main table gives 95% Wilson intervals in brackets.
Six mentions in ten measured answers gives 31% to 83%. Wilson treats answers
as independent, but repeats of the same question tend to behave alike.

**Question bootstrap.** A second table shows how the mention, citation and
source rates vary across questions. Each of 10,000 draws samples as many
questions as were measured, with replacement; each drawn question brings all
its measured answers, repeats and other engines of the same channel
included, and the simulated rate is total hits over total answers in that
draw. A question with more answers keeps that weight. A fixed seed (42) and a
stable question order make the result reproducible. In JSON,
`metrics.questionBootstrap.questions` counts distinct measured questions and
`intervals` gives the 2.5th and 97.5th percentiles as `low` and `high`
fractions for `mentionRate`, `citationRate` and `sourceRate`. With fewer than
two measured questions, `intervals` is `null` and the table shows `n/a`. A
few questions give an unstable interval, and if every question has the same
rate both limits can coincide even on sparse data: more distinct questions
help.

**By kind of question.** A typed panel with more than one kind gets the
rates per channel for discovery, control and brand questions (JSON
`summary.byKind`). A brand question names you, so an answer that repeats
your name to say it knows nothing about you still counts as a mention: brand
rows measure recall, not discovery. Read the discovery rows for
recommendations, and the answers themselves for what brand questions say
about you.

**Most cited sites.** Who the engines quote: directories, review sites,
local press. Those are often easier to get onto than to outrank.

### Comparing with a baseline

`--baseline` compares rates with a previous JSON report. A change is marked
*within noise* unless a two-proportion test at 95% says otherwise, and never
counts as real with fewer than 10 answers on either side. The test uses
answer counts; the question bootstrap describes the uncertainty within each
run.

- Runs on a single channel with the same engines compare `"overall"` and
  per-engine rates, and fill the top-level `gained` and `lost` prompt lists.
- When either run mixes API and CLI engines, or the two runs use different
  channels, there is no pooled `"overall"` comparison. Each channel present
  in both runs with the same engines is compared on its own, with scope
  `"api"` or `"cli"`, and `comparison.byChannel[channel]` holds its `gained`
  and `lost` prompts (the top-level lists stay empty). `comparison.byChannel`
  is absent when no channel could be compared, and a warning names any
  channel present in only one run or with different engines.

### Channels: API engines and CLI agents

API engines (channel `"api"`) and CLI coding agents (channel `"cli"`)
measure different things and are never pooled in text reports, Markdown
reports or comparisons.

- Single-channel runs show an `All engines` row and top-level competitor and
  cited-site tables.
- Mixed runs drop the pooled row and show `All API engines` followed by the
  API engines, then `All CLI agents` followed by the CLI engines, with
  competitors, most cited sites and low-sample notes split per channel.
- In JSON, `summary.byChannel` always holds one `ChannelSummary` per channel
  in the run (`channel`, `engines`, `metrics`, `competitors`, `topDomains`),
  and `summary.mixedChannels` is `true` when both are present.
- `summary.overall`, `summary.competitors` and `summary.topDomains` stay
  pooled across every engine only so older consumers do not break. For mixed
  runs, read `summary.byChannel` or call `channelSummaries(report)`.
- `channelSummaries(report)` also derives per-channel metrics from pre-0.3.0
  reports (without `competitors` and `topDomains`). A pre-0.3.0 report that
  mixes channels and has no raw `results` yields only the channels with a
  single engine; the others are left out, and their comparison suppressed,
  rather than filled with pooled numbers.

### Without API keys: the Codex and Claude Code CLIs

```bash
geocheck visibility visibility.json --engines codex,claude-code --dry-run
geocheck visibility visibility.json --engines codex,claude-code --runs 3 --dir runs/2026-12 --format json -o 2026-12.json
```

Calls count against your ChatGPT or Claude subscription's usage limits
instead of being billed one by one. 30 questions, 2 engines and 3 runs are
180 agent sessions of about half a minute each, so a large run can use up a
5-hour window. With `--dir`, a call that hits the limit is recorded as
`rate_limited`, pauses that engine for the current invocation and resumes in
the next run.

Small models are the default so a long run stays inside the limits:
`gpt-6.1-terra` for Codex and `sonnet` for Claude Code. The lightest are
`--model codex=gpt-6-luna --model claude-code=haiku`; `--model codex=default`
leaves the choice to the CLI's own setting.

Each call is isolated:

- It runs in a new empty temporary folder, deleted afterwards.
- Codex runs with `codex exec` in a read-only sandbox, with
  `--disable shell_tool` and `shell_environment_policy.inherit=none`.
- Claude Code runs with `claude -p --safe-mode`, with only `WebSearch` and
  `WebFetch` enabled (no `CLAUDE.md`, plugins, hooks or MCP servers).
- The question goes on stdin, never on a command line.
- The child process gets only an allowlist of OS, path, locale, proxy and
  TLS certificate, and CLI config directory variables (such as `PATH`,
  `HOME`/`USERPROFILE`, `TEMP`, `CODEX_HOME`, `CLAUDE_CONFIG_DIR`). Provider
  API keys, GitHub tokens and other host secrets never reach it.
- Output from a process that timed out, exited non-zero or did not report a
  complete run is rejected, and common credential patterns are redacted from
  every answer.
- Calls run one at a time by default (`--concurrency 1`).

**Cited** counts the links in the final answer, **In sources** the pages
the agent searched or fetched. These answers come from coding agents with
their own instructions, not from chatgpt.com or claude.ai: they are close
enough to follow a trend month to month, not to say what a customer sees.
Check your provider's subscription terms before running large automated
batches.

### Resumable runs and call budgets

Without `--dir`, answers are held in memory and written at the end. With
`--dir <path>`, every answer is saved atomically as it arrives, so a long or
capped run can stop and resume cleanly:

```bash
geocheck visibility visibility.json --runs 3 --dir runs/2026-12 --max-calls 20
geocheck visibility visibility.json --runs 3 --dir runs/2026-12
geocheck visibility visibility.json --runs 3 --dir runs/2026-12 --retry-errors
```

The directory holds `manifest.json` (the `panelHash`, `panelVersion`, `runs`
and per-engine fingerprints: requested and observed models, location mode,
CLI version), a `.lock` file (exclusive writer lock with PID, hostname and
start time) and one JSON file per `(engine, promptId, run)` under
`records/`. Each record is in one of four states:

| State | Meaning | On the next run |
|---|---|---|
| `pending` | Written just before the request was sent; the process stopped mid-call | Skipped, so an uncertain billable call is never paid twice. `--retry-errors` re-runs it |
| `rate_limited` | Clean rate limit or subscription limit before any billable turn succeeded. Pauses that engine for this invocation; other engines continue. Not counted as a failure | Resumed automatically |
| `completed` | Saved answer | Skipped (no provider call) |
| `error` | Definite error, or an incomplete multi-turn continuation | Skipped unless `--retry-errors` |

Calls are never retried automatically. `--max-calls <n>` caps every provider
call in this invocation, retries and multi-turn HTTP continuations (such as
Anthropic `pause_turn`) included, but not local CLI `--version` probes.

If a run crashed without removing `.lock`, check that the PID recorded in it
has exited before deleting the file by hand.

### Checking the matching by hand

Mentions are found by matching text, and text can mislead. `geocheck label`
shows the saved answers one at a time and asks who each one really names;
`geocheck eval` compares your labels with what the matching counted. Neither
calls an AI engine, so both are free to repeat.

```bash
geocheck label 2026-12.json                              # y, n, u (unsure), s, b, q
geocheck eval 2026-12.json
geocheck eval 2026-12.json --config visibility-v2.json   # try other names and aliases
```

The report is one saved with `--format json`, or downloaded from the
dashboard. Labels go to `2026-12.labels.json`, saved after every answer, so
you can stop and go on later. The verdict of the matching is never shown
while you label. Answers come in a fixed shuffled order, so the first ones
are a fair sample of the rest, unless you skip answers because they are
hard: use `u` (unsure) for those, and the result says how many there were. An
unsure answer is left out of your rates, and still counts for the
competitors you marked. To label in an editor instead, `--template` writes
every answer with empty labels.

| In the result | Meaning |
|---|---|
| **Precision** | Of the answers the matching counted, how many really name you. Low: a common word is being counted |
| **Recall** | Of the answers that really name you, how many were counted. Low: an alias or a spelling is missing |
| **Named (matching)**, **Named (labels)** | The mention rate over the labelled answers, as counted and as labelled |
| **Where they differ** | Every false match and every missed one, with the text around the name |

Competitors get the same rates, and API engines and CLI agents stay apart.
Rates carry 95% Wilson intervals: ten labels say little, 50 or more answers
from different questions say much more.

`--config` matches the saved answers again with another config for the same
domain, so a new alias can be tested before the next paid run. A competitor
is compared only under the exact name it had when you labelled.

Labels identify an answer by its engine, question, run and text. A labels
file can hold answers of several reports about the same brand and domain, and
`eval` uses those that belong to the report you pass.

### Rules it follows

- A failed, rate-limited or pending call is **not measured**, never "not
  mentioned": it is left out of every rate and counted separately.
- If no engine answers at all, the command exits `2` and writes no report.
  Records already saved in `--dir` are kept.
- A change within sampling noise is not reported as real.
- API and CLI channels are never pooled in reports or comparisons.

### Current limits

- Matching is text matching, so it cannot tell a brand made of common words
  from the words themselves: a brand called "Linear" also matches "linear
  regression". Control questions show the problem, and
  [`label` and `eval`](#checking-the-matching-by-hand) measure it.

### How brand matching works

- Space-delimited scripts use `Intl.Segmenter` word boundaries, guided by
  `language`.
- Spaceless scripts (Han, Hiragana, Katakana, Thai, Lao, Khmer, Myanmar) use
  grapheme-bounded substring matching.
- Accents are folded only in Latin scripts, Turkish `ı`/`I`/`İ` included,
  and Greek final sigma `ς` is folded. Non-Latin marks stay intact
  (Devanagari vowel signs, Arabic marks, Japanese dakuten, Thai tone marks).
- Attached prefixes in Arabic or Hebrew (such as `وال...` or `ب...`) are not
  stripped: list common prefixed forms in `aliases`.
- Internationalized domain names such as `bäckerei-müller.example` or
  `例え.example` are normalized with `domainToASCII` and matched in both ASCII
  and Unicode forms, with label-aware hostname boundaries.

## `geocheck logs`

```bash
geocheck logs access.log access.log.1.gz
cat cloudflare-*.json | geocheck logs - --format md -o ai-traffic.md
```

Reads the combined log format (Apache, nginx) and JSON lines with a user
agent and a path field (Cloudflare Logpush, Vercel and Netlify log drains,
nginx JSON), plain or `.gz`, or `-` for stdin. It reports:

- **AI search crawlers** (OAI-SearchBot, PerplexityBot, Claude-SearchBot,
  DuckAssistBot): they build the index an answer engine searches.
- **Live-answer fetches** (ChatGPT-User, Perplexity-User, Claude-User,
  MistralAI-User, meta-externalfetcher): a person asked a question and the
  engine read your page to answer. The pages they read are listed: this is
  the closest thing to a citation log you can get from your own server.
- **Training crawlers** (GPTBot, ClaudeBot, CCBot and others), counted
  separately: they do not affect being cited today.
- **Refused requests**: an answer engine getting 401, 403 or 429 means a
  firewall, bot protection or rate limit is turning it away, whatever
  robots.txt allows.
- **Visits from AI assistants**: people arriving with a ChatGPT, Perplexity,
  Gemini, Copilot or Claude referrer, or with `utm_source=chatgpt.com`
  (which ChatGPT adds to its links), and the pages they land on.

User agents can be spoofed: the counts are what clients claimed to be.

## `geocheck ga4`

Prints a regular expression and the steps to create a custom GA4 channel
"AI assistants" (Session source matches the regex, placed above Referral).
It does not connect to Google Analytics: you create the channel by hand.
Channel groups apply to past data too. The number is a floor: apps and some
browsers send no referrer, and visits from Google AI Overviews and AI Mode
arrive as `google / organic`, mixed with classic search.

## Signals no tool reads for you

- **Ask new customers.** A "How did you find us?" field with "ChatGPT or
  another AI assistant" as an option. For a local business it is often the
  most reliable number of all.
- **Branded searches** in Google Search Console: people who read your name in
  an AI answer often search for it next.
- **Google Business Profile** calls, direction requests and website clicks:
  AI answers about local businesses draw heavily on it.
