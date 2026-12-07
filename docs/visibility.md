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
geocheck visibility visibility.json --runs 3 --format json -o 2026-12.json
geocheck visibility visibility.json --runs 3 --baseline 2026-12.json
```

### The config

```json
{
  "brand": "Example Bakery",
  "aliases": ["Example Bakery Riverside"],
  "domain": "example.com",
  "competitors": [
    { "name": "Other Bakery", "domain": "other-bakery.example" },
    { "name": "Corner Bread Co" }
  ],
  "location": { "country": "US", "region": "Oregon", "city": "Riverside", "timezone": "America/Los_Angeles" },
  "prompts": [
    "best bakery in Riverside",
    "bakery open on Sunday near Riverside"
  ],
  "models": { "openai": "<model id>" }
}
```

- **prompts**: 20 to 50 questions a real customer would type, in their
  language, with the city in the text. Mix generic ones ("best bakery in
  Riverside") with specific ones ("gluten free birthday cake Riverside").
  Do not put your brand in them: that measures recall, not discovery.
- **aliases**: other names people use. Matching ignores case, accents and
  punctuation, and only counts whole words. A brand made of common words
  ("The Bakery") will match too often: use a more specific alias.
- **competitors**: the businesses you lose customers to. With a `domain`,
  their citations are counted too.
- **location**: sent to the engines that support an approximate location
  (OpenAI, Perplexity, Claude). The Gemini API has none, so keep the city in
  the question.

API keys come only from the environment: `OPENAI_API_KEY`,
`PERPLEXITY_API_KEY`, `GEMINI_API_KEY` (or `GOOGLE_API_KEY`),
`ANTHROPIC_API_KEY`. Every engine with a key is used unless `--engines`
says otherwise. Default models are in `src/visibility/engines.ts`; override
them with `--model openai=<id>` or `models` in the config. For Perplexity the
value is an effort preset (`fast`) or a `provider/model` id.

### What is measured

For every answer:

| Measure | Meaning |
|---|---|
| **Mentioned** | The brand, an alias or the domain appears in the answer text. |
| **Cited** | The answer links a page on your domain (or a subdomain) as a source. |
| **In sources** | A page on your domain was among the pages the engine consulted, cited or not. In sources but rarely cited usually means the content is found but not quotable. |
| **Position** | Among the brands the answer names (you and your competitors), where you appear: 1 is first. |
| **Share of voice** | Your mentions divided by all brand mentions (you plus competitors). |

Rates come with a 95% interval in brackets (Wilson score). With 10 answers,
60% means "somewhere between 31% and 83%": use `--runs 3` and enough
questions for a baseline worth comparing.

**Most cited sites** shows who the engines quote: directories, review sites,
local press. Those are often easier to get onto than to outrank.

### Rules it follows

- A failed call is **not measured**, never "not mentioned": it is left out of
  every rate and counted separately. If no engine answers at all, the command
  exits 2 and writes no report.
- Rate limits and network errors are retried twice with a growing pause.
- `--baseline` compares the overall and per-engine rates. A change is marked
  *within noise* unless a two-proportion test at 95% says otherwise, and
  never counts as real with fewer than 10 answers on either side.
- API answers come from the providers' APIs with web search on and no system
  prompt. They are close to, not identical with, what the consumer apps show
  a signed-in person, whose history and location also change the answer.
- The JSON report keeps every answer's full text and sources, so a number can
  always be traced back to what the engine said.

Each API call is billed by its provider, web search included. `--dry-run`
prints the number of calls first: 30 questions, 4 engines and 3 runs are 360
calls.

### Without API keys: the Codex and Claude Code CLIs

```bash
geocheck visibility visibility.json --engines codex,claude-code --dry-run
geocheck visibility visibility.json --engines codex,claude-code --runs 3 --format json -o 2026-12.json
```

| Engine | Runs | Signed in with |
|---|---|---|
| `codex` | `codex exec` with live web search | your ChatGPT plan (`codex login`) |
| `claude-code` | `claude -p` with only WebSearch and WebFetch | your Claude plan (`claude` then `/login`) |

These two engines are never picked by default: name them in `--engines`.
Calls count against the subscription's usage limits instead of being billed
one by one. 30 questions, 2 engines and 3 runs are 180 agent sessions of
about half a minute each, so a large run can use up a 5-hour window; a
call that hits the limit is reported as failed, not retried.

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
follow a trend month to month, not to say what a customer sees. Do not mix
CLI and API engines in the same baseline comparison, and check your
provider's subscription terms before running large automated batches.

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
