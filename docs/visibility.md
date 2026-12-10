# Measuring AI visibility

`geocheck <url>` tells you whether a site is *ready* to be read and cited by
AI answer engines. It cannot tell you whether that is *happening*. These
three commands measure the outcome, from the most direct signal to the most
indirect one:

| Command | Answers | Needs |
|---|---|---|
| `geocheck visibility` | When customers ask, do ChatGPT, Perplexity, Gemini and Claude name you, cite you, or someone else? | API keys (billed per call), or the Codex and Claude Code CLIs on your subscription |
| `geocheck logs` | Do AI crawlers reach the site, which pages do live answers read, and how many people arrive from an assistant? | Server access logs |
| `geocheck ga4` | A GA4 channel that groups visits from AI assistants, so you can see their leads. | A GA4 property |

Take a measurement **before** changing the site, then repeat it monthly with
the same questions. One snapshot says little: answers vary between runs, and
the trend is what counts.

## `geocheck visibility`

```bash
geocheck visibility --init > visibility.json   # edit it
geocheck visibility visibility.json --dry-run --runs 3
geocheck visibility visibility.json --runs 3 --dir runs/2026-12 --format json -o 2026-12.json
geocheck visibility visibility.json --runs 3 --dir runs/2027-01 --baseline 2026-12.json
```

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

- **prompts**: 20 to 50 questions a real customer would type, in their
  language, with the city in the text. Supports either legacy `string[]` or
  typed objects `{ id, text, kind: "discovery" | "control" | "brand" }` (do not
  mix both in one file). In typed panels, `discovery` prompts are checked
  against the brand, aliases and domains so you do not accidentally measure
  recall instead of discovery.
- **panelVersion**: optional human label for a frozen panel. Every panel also
  gets a canonical SHA-256 `panelHash` computed over `brand`, `aliases`,
  `domain`/`domains`, `competitors`, `language`, `location` and prompts
  (`models` and `panelVersion` are excluded).
- **language**: optional BCP-47 tag (such as `en-US`, `it-IT`, `ja-JP`,
  `hi-IN`, `tr-TR`, `ar`) used for `Intl.Segmenter` word boundaries.
- **domain / domains**: primary domain plus optional extra brand domains
  (e.g. regional ccTLDs). Unicode IDNs such as `bäckerei-müller.example` or
  `例え.example` are normalized with `domainToASCII` and matched in both ASCII
  and Unicode forms with label-aware hostname boundaries.
- **aliases**: other names people use. Matching folds accents only on Latin
  scripts (including Turkish `ı`/`I`/`İ`) and folds Greek final sigma `ς`,
  while keeping non-Latin marks intact (Devanagari vowel signs, Arabic marks,
  Japanese dakuten, Thai tone marks). Space-delimited scripts use
  `Intl.Segmenter` word boundaries; spaceless scripts (Han, Hiragana, Katakana,
  Thai, Lao, Khmer, Myanmar) use grapheme-bounded substring matching. Attached
  prefixes in Arabic or Hebrew (for example `وال...` or `ب...`) are not
  stripped automatically: list any common prefixed forms in `aliases`.
- **competitors**: the businesses you lose customers to. With `domain` (or
  extra `domains`), their citations are counted too.
- **location**: sent to the engines that support an approximate location
  (OpenAI and Anthropic accept any of `country`, `region`, `city`, `timezone`;
  Perplexity accepts `country`, `region`, `city`). `location.timezone` must be
  a named IANA zone such as `Europe/Rome` (numeric offsets like `+02:00` are
  rejected). Gemini and the CLI engines have no location setting, so keep the
  city in the question. When `location` is omitted, OpenAI web search may
  default to the US, and the report flags that in engine metadata and notes.

API keys come only from the environment: `OPENAI_API_KEY`,
`PERPLEXITY_API_KEY`, `GEMINI_API_KEY` (or `GOOGLE_API_KEY`),
`ANTHROPIC_API_KEY`. Every engine with a key is used unless `--engines`
says otherwise. Default models are in `src/visibility/engines.ts`; override
them with `--model openai=<id>` or `models` in the config. For Perplexity the
value is an effort preset (`fast`) or a `provider/model` id.

### Resumable runs and call budgets (`--dir`, `--max-calls`, `--retry-errors`)

Pass `--dir <path>` to save every answer atomically as it arrives so a long or
capped run can stop and resume cleanly:

```bash
geocheck visibility visibility.json --runs 3 --dir runs/2026-12 --max-calls 20
geocheck visibility visibility.json --runs 3 --dir runs/2026-12
geocheck visibility visibility.json --runs 3 --dir runs/2026-12 --retry-errors
```

- **Store layout**: `manifest.json` (records `panelHash`, `panelVersion`,
  `runs` and per-engine fingerprints including requested/observed models,
  location mode and CLI version), `.lock` (exclusive writer lock holding PID,
  hostname and start time), and one atomically replaced JSON file per
  `(engine, promptId, run)` under `records/`.
- **Four record states**:
  - `pending`: written atomically before sending the request. If a process
    crashes mid-call, the slot stays `pending` and is NOT auto-retried on
    resume (preventing blind double-billing on uncertain API calls); pass
    `--retry-errors` to re-run it.
  - `rate_limited`: clean rate limit or subscription usage-limit rejection
    before any billable turn succeeded. Pauses further dispatches to that
    engine for the current invocation (other engines continue), does not count
    as a failed call, and resumes automatically on the next run.
  - `completed`: saved answer; skipped on resume (0 provider calls).
  - `error`: definite error or incomplete multi-turn continuation; skipped on
    resume unless `--retry-errors` is passed.
- **Cost policy**: automatic retries default to `0` so billable API calls are
  never silently replayed. `--max-calls <n>` caps every provider call in the
  current invocation, including retries and multi-turn HTTP continuations
  (such as Anthropic `pause_turn`), while excluding local CLI `--version`
  probes.
- **Lock recovery**: if a run crashes without removing `.lock`, verify that the
  PID recorded in `.lock` has exited before deleting `.lock` manually.

### What is measured

For every answer:

| Measure | Meaning |
|---|---|
| **Mentioned** | The brand, an alias or a brand domain appears in the answer text. |
| **Cited** | The answer links a page on one of your domains (or subdomains) as a source. A link that only repeats a URL or domain written in the question is an echo, not a citation: it does not count (another page of the same site still does). |
| **In sources** | A page on one of your domains was among the pages the engine consulted, cited or not. In sources but rarely cited usually means the content is found but not quotable. For Codex CLI and Claude Code, whose citations are links read from the answer text, only pages the agent actually fetched or found in a search count here. |
| **Position** | Among the brands the answer names (you and your competitors), where you appear: 1 is first. |
| **Share of voice** | Your mentions divided by all brand mentions (you plus competitors). |

The main table gives 95% Wilson intervals in brackets. For example, six
mentions in ten measured answers gives a Wilson interval of 31% to 83%.
Wilson treats answers as independent. Repeats of a question can behave alike.

The question bootstrap table shows how the mention, citation and source
inclusion rates vary across the measured questions. Each of 10,000 draws of
a panel samples as many questions as were measured, with replacement. Each
selected question contributes all its measured answers, including repeats
and answers from different engines within the same channel. Each simulated
rate is the total hits divided by the total answers in that draw. With
unequal coverage, a question with more answers keeps that weight. A fixed
seed (42) and stable question order make the results reproducible.

In JSON, `metrics.questionBootstrap.questions` counts distinct measured
questions. The `intervals` object gives the 2.5th and 97.5th percentiles as
`low` and `high` fractions for `mentionRate`, `citationRate` and `sourceRate`.
With fewer than two measured questions, `intervals` is `null` and the table
shows `n/a`. Mixed runs provide these ranges per engine and channel. Older
summaries may omit `questionBootstrap`.

A small set of questions gives an unstable interval. If every question has
the same observed rate, both limits can coincide even when the data are
sparse. More distinct questions help measure variation across the panel.

With a typed panel that has more than one kind of question, **By kind of
question** repeats the rates per channel for discovery, control and brand
questions. A brand question names you, so an answer that repeats your name to
say it knows nothing about you still counts as a mention: brand rows measure
recall, not discovery. Read the discovery rows for recommendations and the
answers themselves for what brand questions say about you. In JSON this is
`summary.byKind`.

**Most cited sites** shows who the engines quote: directories, review sites,
local press. Those are often easier to get onto than to outrank.

### Rules it follows

- A failed, rate-limited or pending call is **not measured**, never "not
  mentioned": it is left out of every rate and counted separately. If no engine
  answers at all, the command exits 2 and writes no report (while preserving
  records already saved in `--dir`).
- `--baseline` compares rates against a previous JSON report. Single-channel
  runs on the same channel and engine set compare `"overall"` and per-engine
  rates and populate top-level `gained` and `lost`. When either run mixes API
  and CLI engines (or the runs use different channels), no pooled `"overall"`
  comparison is computed: each channel present in both runs with matching
  engines is compared separately with scope `"api"` (`API engines`) or `"cli"`
  (`CLI agents`), and `comparison.byChannel[channel]` holds that channel's
  `gained` and `lost` prompts (leaving top-level `gained` and `lost` empty).
  `comparison.byChannel` is absent when no channel could be compared, and a
  warning names any channel present in only one run or with different engines.
  A change is marked *within noise* unless a two-proportion test at 95% says
  otherwise, and never counts as real with fewer than 10 answers on either
  side. This test uses answer counts. The question bootstrap describes
  uncertainty within each run.
- API answers come from the providers' APIs with web search on and no system
  prompt. They are close to, not identical with, what the consumer apps show
  a signed-in person, whose history and location also change the answer.
- The JSON report keeps every answer's full text and sources, so a number can
  always be traced back to what the engine said.

### Channels: API engines and CLI coding agents

API engines (`openai`, `perplexity`, `gemini`, `anthropic`, channel `"api"`)
and CLI coding agents (`codex`, `claude-code`, channel `"cli"`) measure
different things and are never pooled in text reports, Markdown reports or
baseline comparisons.

- **`summary.byChannel`**: always populated by `summarize()`, with one
  `ChannelSummary` per channel present in the run (`"api"`, `"cli"`). Each
  entry carries `channel`, `engines`, `metrics`, `competitors` and
  `topDomains` computed strictly from that channel's engines.
- **`summary.mixedChannels`**: `true` when the run includes both API engines
  and CLI coding agents.
- **`channelSummaries(report)`**: helper that returns `summary.byChannel` on
  current reports and derives per-channel metrics from older pre-0.3.0 JSON
  reports (where `competitors` and `topDomains` are absent). A pre-0.3.0
  report without raw `results` that mixes channels only yields channels with
  a single engine; the others are left out (and their comparison suppressed)
  rather than filled with pooled numbers.
- **`summary.overall` (compatibility only)**: remains pooled across all
  engines in the JSON payload so older consumers do not break. For mixed runs,
  read `summary.byChannel` (or call `channelSummaries(report)`) instead of
  `summary.overall`, `summary.competitors` or `summary.topDomains`.
- **Reports**: single-channel runs render the `All engines` row and top-level
  competitor and cited-site tables. Mixed runs omit the pooled `All engines`
  row and render `All API engines` followed by the API engine rows and
  `All CLI agents` followed by the CLI engine rows, with `Competitors`,
  `Most cited sites` and low-sample notes split per channel.
- **Comparisons**: `MetricChange.scope` is `"overall"` (single-channel runs
  with the same channel and engines), `"api"` or `"cli"` (one channel of a
  mixed or channel-differing comparison), or an engine id. Per-channel
  gained/lost prompts live under `comparison.byChannel`.

Each API call is billed by its provider, web search included. `--dry-run`
prints the plan, panel hash, location mode and number of calls first: 30
questions, 4 engines and 3 runs are 360 calls.

### Without API keys: the Codex and Claude Code CLIs

```bash
geocheck visibility visibility.json --engines codex,claude-code --dry-run
geocheck visibility visibility.json --engines codex,claude-code --runs 3 --dir runs/2026-12 --format json -o 2026-12.json
```

| Engine | Runs | Signed in with |
|---|---|---|
| `codex` | `codex exec` with live web search | your ChatGPT plan (`codex login`) |
| `claude-code` | `claude -p` with only WebSearch and WebFetch | your Claude plan (`claude` then `/login`) |

These two engines are never picked by default: name them in `--engines`.
Calls count against the subscription's usage limits instead of being billed
one by one. 30 questions, 2 engines and 3 runs are 180 agent sessions of
about half a minute each, so a large run can use up a 5-hour window; with
`--dir`, a call that hits the limit is recorded as `rate_limited`, pauses that
engine for the current invocation, and resumes cleanly in the next window.

How each call runs:

- in a new empty temporary folder, deleted afterwards, with Codex in a
  read-only sandbox with `shell_tool` disabled (`--disable shell_tool`,
  `shell_environment_policy.inherit=none`) or Claude Code in safe mode with
  only `WebSearch` and `WebFetch` enabled (no `CLAUDE.md`, plugins, hooks or
  MCP servers);
- the question goes on stdin, never on a command line;
- only a minimal allowlist of OS, path, locale and CLI config directory
  variables (`PATH`, `HOME`/`USERPROFILE`, `TEMP`, `CODEX_HOME` or
  `CLAUDE_CONFIG_DIR`) is passed to the child process, so provider API keys,
  GitHub tokens and other host secrets never reach the CLI;
- concurrency defaults to 1 for CLI runs, partial output from a timed-out or
  failed CLI process is rejected, and common credential patterns are redacted
  before any answer is returned;
- small models by default, so a long run stays inside the subscription
  limits: `gpt-6.1-terra` for Codex and `sonnet` for Claude Code. The
  lightest are `--model codex=gpt-6-luna --model claude-code=haiku`;
  `--model codex=default` leaves the choice to the CLI's own setting. Keep
  the same models from one month to the next, or the comparison measures the
  model change.

**Cited** counts the links in the final answer, **In sources** the pages the
agent searched or fetched. Neither CLI has a location setting, so keep the
city in the question. The answers come from coding agents with their own
instructions, not from chatgpt.com or claude.ai: they are close enough to
follow a trend month to month, not to say what a customer sees. If you run
CLI and API engines together, reports and baseline comparisons keep the two
channels separate (`summary.byChannel`, `comparison.byChannel`, `All API
engines` and `All CLI agents`) and never pool them. Check your provider's
subscription terms before running large automated batches.

## `geocheck logs`

```bash
geocheck logs access.log access.log.1.gz
cat cloudflare-*.json | geocheck logs - --format md -o ai-traffic.md
```

Reads the combined log format (Apache, nginx) and JSON lines with a user
agent and a path field (Cloudflare Logpush, Vercel and Netlify log drains,
nginx JSON). It reports:

- **AI search crawlers** (OAI-SearchBot, PerplexityBot, Claude-SearchBot,
  DuckAssistBot): they build the index an answer engine searches.
- **Live-answer fetches** (ChatGPT-User, Perplexity-User, Claude-User,
  MistralAI-User, meta-externalfetcher): a person asked a question and the
  engine read your page to answer. The pages they read are listed: this is
  the closest thing to a citation log you can get from your own server.
- **Training crawlers** (GPTBot, ClaudeBot, CCBot...), counted separately:
  they do not affect being cited today.
- **Refused requests**: an answer engine getting 401, 403 or 429 means a
  firewall, bot protection or rate limit is turning it away, whatever
  robots.txt allows.
- **Visits from AI assistants**: people arriving with a ChatGPT, Perplexity,
  Gemini, Copilot or Claude referrer, or with `utm_source=chatgpt.com` (which
  ChatGPT adds to its links), and the pages they land on.

User agents can be spoofed: the counts are what clients claimed to be.

## `geocheck ga4`

Prints the regular expression and the steps for a custom GA4 channel
"AI assistants" (Session source matches the regex, placed above Referral).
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
