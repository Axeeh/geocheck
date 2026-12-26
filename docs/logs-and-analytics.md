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

Files can be plain or `.gz`, and `-` reads standard input. Nothing from your
logs is sent anywhere.

The report separates what each visit means:

| Group | Who | What it tells you |
|---|---|---|
| **AI search crawlers** | OAI-SearchBot, PerplexityBot, Claude-SearchBot, DuckAssistBot | They build the index an answer engine searches, so you want to see them |
| **Live-answer fetches** | ChatGPT-User, Perplexity-User, Claude-User, MistralAI-User, meta-externalfetcher | Someone asked a question and the engine opened your page to answer it. The report lists the pages: it is the closest thing to a citation log on your own server |
| **Training crawlers** | GPTBot, ClaudeBot, CCBot and others | They collect text for future models. They do not affect whether you are cited today |
| **Refused requests** | Any of the above that got a 401, 403 or 429 | A firewall, bot protection or rate limit is turning them away, whatever robots.txt says |
| **Visits from AI assistants** | People arriving from ChatGPT, Perplexity, Gemini, Copilot, Claude and others | Real visitors, with the pages they land on. Recognized by referrer, or by the `utm_source=chatgpt.com` that ChatGPT adds to its links |

### Check the IP addresses

A user agent is a claim, not an identity: anyone can send a request that says
"GPTBot". Most operators publish the addresses their crawlers use, so the claim
can be checked:

```bash
geocheck logs access.log --verify-ips
```

geocheck downloads the lists below and compares them with the addresses in your
log on your machine. Each request gets one of three answers:

| Answer | Meaning |
|---|---|
| **Verified** | The address is in the ranges the operator publishes for that crawler |
| **Outside published ranges** | The list was read and the address is not in it. Usually someone else is using the name |
| **Not verified** | The check could not be made. It says nothing about who it was |

A request is "not verified" when the operator publishes no list, the list could
not be read, or the log has no usable address: missing, private, masked for
privacy (ending in `.0` or `::`), or of an IP version the list does not cover.

| Crawler | List | Documented by |
|---|---|---|
| OAI-SearchBot, ChatGPT-User, GPTBot | [searchbot.json](https://openai.com/searchbot.json), [chatgpt-user.json](https://openai.com/chatgpt-user.json), [gptbot.json](https://openai.com/gptbot.json) | [OpenAI](https://developers.openai.com/api/docs/bots) |
| PerplexityBot, Perplexity-User | [perplexitybot.json](https://www.perplexity.ai/perplexitybot.json), [perplexity-user.json](https://www.perplexity.ai/perplexity-user.json) | [Perplexity](https://docs.perplexity.ai/docs/resources/perplexity-crawlers) |
| Claude-SearchBot, Claude-User, ClaudeBot | [bots.json](https://claude.com/crawling/bots.json) | [Anthropic](https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler) |
| MistralAI-User | [mistralai-user-ips.json](https://mistral.ai/mistralai-user-ips.json) | [Mistral](https://docs.mistral.ai/robots) |
| DuckAssistBot | [duckassistbot.json](https://duckduckgo.com/duckassistbot.json) | [DuckDuckGo](https://duckduckgo.com/duckduckgo-help-pages/results/duckassistbot) |
| CCBot | [ccbot.json](https://index.commoncrawl.org/ccbot.json) | [Common Crawl](https://commoncrawl.org/ccbot) |
| Amazonbot | [amazonbot-ip-addresses.json](https://amzndevresources.com/amazonbot/amazonbot-ip-addresses.json) | [Amazon](https://developer.amazon.com/amazonbot) |
| Applebot | [applebot.json](https://search.developer.apple.com/applebot.json) | [Apple](https://support.apple.com/en-us/119829) |
| Googlebot | [common-crawlers.json](https://developers.google.com/static/crawling/ipranges/common-crawlers.json) | [Google](https://developers.google.com/crawling/docs/crawlers-fetchers/verify-google-requests) |
| bingbot | [bingbot.json](https://www.bing.com/toolbox/bingbot.json) | The file itself, on bing.com |

Always "not verified", because we found no list published by the operator:
meta-externalagent and meta-externalfetcher
([Meta's crawler page](https://developers.facebook.com/documentation/sharing/webmasters/web-crawlers)
links none), Bytespider, cohere-ai and anthropic-ai.

Two things can put a real crawler outside the ranges:

- **A CDN or proxy in front of your server.** If the log holds its address
  instead of the visitor's, nothing matches. Log the real client address first,
  for example with nginx's `real_ip` module.
- **An old log.** The lists are today's, and operators change them.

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
