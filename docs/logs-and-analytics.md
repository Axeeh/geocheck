# Logs and analytics

[`geocheck visibility`](visibility.md) asks AI engines about you. This page is
about the other side: what your own server and analytics already know.

## Server logs

```bash
geocheck logs access.log access.log.1.gz
cat cloudflare-*.json | geocheck logs - --format md -o ai-traffic.md
```

`geocheck logs` reads:

- the combined log format of Apache and nginx;
- JSON lines with a user agent and a path field, such as Cloudflare Logpush,
  Vercel and Netlify log drains, or nginx JSON logs.

Files can be plain or `.gz`, and `-` reads standard input. Nothing is sent
anywhere.

The report separates what each visit means:

| Group | Who | What it tells you |
|---|---|---|
| **AI search crawlers** | OAI-SearchBot, PerplexityBot, Claude-SearchBot, DuckAssistBot | They build the index an answer engine searches, so you want to see them |
| **Live-answer fetches** | ChatGPT-User, Perplexity-User, Claude-User, MistralAI-User, meta-externalfetcher | Someone asked a question and the engine opened your page to answer it. The report lists the pages: it is the closest thing to a citation log on your own server |
| **Training crawlers** | GPTBot, ClaudeBot, CCBot and others | They collect text for future models. They do not affect whether you are cited today |
| **Refused requests** | Any of the above that got a 401, 403 or 429 | A firewall, bot protection or rate limit is turning them away, whatever robots.txt says |
| **Visits from AI assistants** | People arriving from ChatGPT, Perplexity, Gemini, Copilot, Claude and others | Real visitors, with the pages they land on. Recognized by referrer, or by the `utm_source=chatgpt.com` that ChatGPT adds to its links |

A user agent is a claim, not an identity: anyone can send a request that says
"GPTBot".

## Google Analytics 4

```bash
geocheck ga4
```

This prints a regular expression and the steps to create an "AI assistants"
channel in GA4, so those visits and the leads they bring stop being mixed with
other referrals. geocheck does not connect to Google Analytics: you create the
channel by hand. Channel groups also apply to past data.

Read the number as a minimum. Apps and some browsers send no referrer, and
visits from Google's AI Overviews and AI Mode arrive as `google / organic`,
together with classic search.

## Signals no tool can read for you

- **Ask new customers.** Add "ChatGPT or another AI assistant" to your "How did
  you find us?" question. For a local business this is often the most reliable
  number of all.
- **Branded searches in Google Search Console.** People who read your name in an
  AI answer often search for it next.
- **Google Business Profile** calls, direction requests and website clicks.
