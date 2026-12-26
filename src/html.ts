/**
 * Regex-based HTML reading. No DOM, no dependencies: it only needs to be good
 * enough to measure the head, the headings, the text volume and a few links.
 */
import { hreflangFromHead } from "./hreflang.js";
import type { JsonLdItem, PageData } from "./types.js";

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", egrave: "è", eacute: "é", agrave: "à",
  igrave: "ì", ograve: "ò", ugrave: "ù", Egrave: "È", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”",
  hellip: "…", ndash: "–", mdash: "—", middot: "·", laquo: "«", raquo: "»", copy: "©", euro: "€",
  auml: "ä", ouml: "ö", uuml: "ü", szlig: "ß", ccedil: "ç", ntilde: "ñ",
};

export function decode(s = ""): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n: string) => NAMED[n] ?? m);
}

export const clean = (s = ""): string => decode(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
export const countWords = (s = ""): number => (s.match(/[\p{L}\p{N}’']+/gu) || []).length;

export function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  const inner = tag.replace(/^<\s*[a-zA-Z0-9]+/, "").replace(/\/?>$/, "");
  let m: RegExpExecArray | null;
  while ((m = re.exec(inner))) out[m[1].toLowerCase()] = decode(m[3] ?? m[4] ?? m[5] ?? "");
  return out;
}

export const tags = (html: string, name: string): Record<string, string>[] =>
  (html.match(new RegExp(`<${name}\\b[^>]*>`, "gi")) || []).map(attrs);

export function stripNoise(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, " ");
}

const MAIN_SHELL_MAX_WORDS = 25;
const MAIN_FALLBACK_MIN_WORDS = 60;
const MAIN_FALLBACK_RATIO = 4;

/**
 * Content HTML: <main> when it holds real content, otherwise the body without
 * nav, header, footer and aside. Falls back when <main> is a near-empty shell
 * (fewer than 25 words) and the chrome-stripped body holds substantially more
 * text (at least 60 words and at least 4x the <main> word count).
 */
export function mainHtml(html: string): string {
  const noNoise = stripNoise(html);
  const body = noNoise.match(/<body\b[\s\S]*?<\/body>/i)?.[0]
    ?? noNoise.replace(/<head\b[\s\S]*?<\/head>/gi, " ");
  const fallback = body.replace(/<(nav|header|footer|aside)\b[\s\S]*?<\/\1>/gi, " ");
  const main = noNoise.match(/<main\b[\s\S]*?<\/main>/i)?.[0];
  if (!main) return fallback;
  const mainWords = countWords(clean(main));
  if (mainWords < MAIN_SHELL_MAX_WORDS) {
    const fallbackWords = countWords(clean(fallback));
    if (fallbackWords >= Math.max(MAIN_FALLBACK_MIN_WORDS, mainWords * MAIN_FALLBACK_RATIO)) {
      return fallback;
    }
  }
  return main;
}

/** A language tag with a region or script: "en-US", "pt_BR", "zh-Hans", "es-419". */
const REGION_LOCALE = /^[a-z]{2,3}[-_](?:[a-z]{2}|\d{3}|(?:hans|hant|latn|cyrl|arab|deva|jpan|kore|grek|hebr|thai)(?:[-_][a-z]{2})?)$/i;

/**
 * True for the site root ("/", "/index.html") or a locale-only root: "/en-US/",
 * "/it/it/", or a single language code ("/it/") when it is the page's own language.
 * A bare two-letter section such as "/ai/" or "/tv/" is not a home page.
 */
export function isHomePath(url: string, lang?: string | null): boolean {
  try {
    const pathname = new URL(url).pathname.replace(/\/+$/, "") || "/";
    if (pathname === "/" || /^\/index\.html?$/i.test(pathname)) return true;
    const segments = pathname.split("/").filter(Boolean).map((s) => s.toLowerCase());
    const primary = (lang ?? "").toLowerCase().split(/[-_]/)[0];
    if (segments.length === 1) {
      const [s] = segments;
      return REGION_LOCALE.test(s) || (/^[a-z]{2,3}$/.test(s) && s === primary);
    }
    if (segments.length === 2) {
      // Country plus language ("/it/it/", "/ch/fr/"): both short codes, one of them the page language.
      return segments.every((s) => /^[a-z]{2}$/.test(s)) && (!primary || segments.includes(primary));
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Two-digit country calling codes (ITU-T E.164). Calling codes are prefix-free:
 * a code starting with 1 or 7 has one digit, these have two, any other has three.
 */
const TWO_DIGIT_CODES = new Set([
  "20", "27", "30", "31", "32", "33", "34", "36", "39", "40", "41", "43", "44", "45", "46", "47", "48", "49",
  "51", "52", "53", "54", "55", "56", "57", "58", "60", "61", "62", "63", "64", "65", "66",
  "81", "82", "84", "86", "90", "91", "92", "93", "94", "95", "98",
]);

/** The calling code at the start of international digits (without "+"), such as "44" for "442079460000". */
export function callingCode(digits: string): string {
  if (/^[17]/.test(digits)) return digits.slice(0, 1);
  return TWO_DIGIT_CODES.has(digits.slice(0, 2)) ? digits.slice(0, 2) : digits.slice(0, 3);
}

/**
 * National (trunk) prefix of a calling code, dropped when the code is
 * prepended to a national number. Any code not listed drops one leading "0",
 * the most common trunk prefix. `null` marks countries where the leading 0 is
 * part of the number and is dialled from abroad too. The length lookaheads
 * check the national number that remains, so a number written without its
 * trunk prefix keeps all its digits.
 */
const TRUNK: Record<string, RegExp | null> = {
  "39": null, "378": null, "379": null, // Italy, San Marino, Vatican City: 02 1234 5678 is +39 02 1234 5678
  "225": null, "229": null, "242": null, // Cote d'Ivoire, Benin, Republic of the Congo: numbers starting with 0
  "1": /^1(?=\d{10}$)/, // NANP: 1 202 555 0100
  "7": /^8(?=\d{10}$)/, // Russia, Kazakhstan: 8 495 123 45 67
  "36": /^06(?=\d{8,9}$)/, // Hungary: 06 1 234 5678
  "370": /^[08](?=\d{8}$)/, // Lithuania: 8, replaced by 0 from 2025
  "375": /^8?0(?=\d{9}$)/, // Belarus: 8 017 123 45 67, also written 017 123 45 67
};

/** True when a calling code's leading 0 is part of the number, dialled from abroad too (+39, +225, ...). */
export const keepsLeadingZero = (code: string): boolean => TRUNK[code] === null;

/** Any Unicode decimal digit (Arabic-Indic, Devanagari, fullwidth, ...) as its ASCII digit. */
function asciiDigits(s: string): string {
  return s.replace(/\p{Nd}/gu, (ch) => {
    const cp = ch.codePointAt(0) as number;
    if (cp < 0x80) return ch;
    // Unicode encodes every decimal digit set as a contiguous 0-9 run, so the
    // offset from the start of the run, modulo 10, is the digit's value.
    let start = cp;
    while (/\p{Nd}/u.test(String.fromCodePoint(start - 1))) start--;
    return String((cp - start) % 10);
  });
}

/** Telephone keypad letters, for vanity numbers such as 1-800-FLOWERS. */
const KEYPAD = "22233344455566677778889999";

/**
 * Normalizes a phone number for comparison, keeping only the line itself:
 * - any script's digits become ASCII and fullwidth "＋" becomes "+";
 * - an extension, a pause or a tel: URI parameter (";ext=") is left out, and a
 *   label before the number is ignored; a local number keeps its
 *   ";phone-context=" as "@context", so lines in different contexts differ;
 * - a vanity number ending in capitals after a hyphen or dot (1-800-FLOWERS)
 *   is read on the keypad;
 * - "00" becomes "+", and "(0)" right after the calling code ("+44 (0)20") is
 *   the national prefix, dropped where the country does not dial it from
 *   abroad (Italy does: "+39 (0)2" is "+39 02"). Any other 0 is a digit, so a
 *   wrongly written "+44 020" stays different from "+44 20";
 * - a number without a country code gets `prefix` when one is given (e.g.
 *   "+44"), minus that country's trunk prefix: "+44" and "020 7946 0000" give
 *   "+442079460000", "+39" and "02 1234 5678" give "+390212345678". A calling
 *   code without its own rule drops one leading 0, the most common trunk prefix.
 */
export function normPhone(s: string, prefix?: string): string {
  let raw = s;
  try {
    raw = decodeURIComponent(s);
  } catch {
    // keep the raw value
  }
  raw = asciiDigits(raw.replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)));
  // ";phone-context=" from a tel: URI, or the "@context" this function wrote before.
  let context = raw.match(/;\s*phone-context=([^;]+)/i)?.[1].trim();
  const marked = raw.trim().match(/^(\d+)@(\S+)$/);
  if (!context && marked) [raw, context] = [marked[1], marked[2]];
  raw = raw.split(/[;,#]|(?<![A-Za-z])(?:ext|extn|extension|x)\.?\s*(?=\d)/i)[0];
  raw = raw.slice(Math.max(0, raw.search(/\(?[+\d]/)));
  if (/^\+?[\d\s().\-/]*\d[-.][A-Z][A-Z\d.\-]*$/.test(raw.trim())) {
    raw = raw.replace(/[A-Z]/g, (c) => KEYPAD[c.charCodeAt(0) - 65]);
  }
  let d = raw.replace(/[^\d+()]/g, "").replace(/^\((\+\d{1,3})\)/, "$1");
  if (d.startsWith("00")) d = "+" + d.slice(2);
  if (d.startsWith("+")) {
    const body = d.slice(1);
    const code = callingCode(body.replace(/[()]/g, ""));
    // "(0)" right after the code is the national prefix, unless the country
    // dials it from abroad. A "0" written without brackets is part of the number.
    if (body.startsWith(code + "(0)")) return "+" + code + (TRUNK[code] === null ? "0" : "") + body.slice(code.length + 3).replace(/[()]/g, "");
    return "+" + body.replace(/[()]/g, "");
  }
  d = d.replace(/[()]/g, "");
  if (context) return `${d}@${context.startsWith("+") ? "+" + context.replace(/\D/g, "") : context.toLowerCase()}`;
  if (prefix && d.length >= 6) {
    const code = prefix.replace(/\D/g, "");
    const trunk = code in TRUNK ? TRUNK[code] : /^0/;
    d = prefix + (trunk ? d.replace(trunk, "") : d);
  }
  return d;
}

/**
 * True when two phone numbers are the same line. Both are normalized first. A
 * national number written without a country code matches an international one
 * when that number's calling code, applied with its trunk rules, gives the
 * same number, so "020 7946 0000" matches "+442079460000" even when no prefix
 * was configured.
 */
export function samePhone(a: string, b: string): boolean {
  const x = normPhone(a), y = normPhone(b);
  if (x === y) return true;
  const intl = x.startsWith("+") ? x : y.startsWith("+") ? y : null;
  const local = intl === x ? y : x;
  if (!intl || local.startsWith("+") || local.includes("@")) return false;
  return normPhone(local, "+" + callingCode(intl.slice(1))) === intl;
}

const ASSET = /\.(pdf|jpe?g|png|webp|avif|gif|svg|zip|mp4|webm|mp3)$/i;

const ADDRESS_KEYS = ["streetAddress", "addressLocality", "addressRegion", "postalCode", "addressCountry"] as const;

const firstString = (value: unknown): string | null =>
  ([] as unknown[]).concat(value ?? []).find((v): v is string => typeof v === "string" && Boolean(v.trim())) ?? null;

const hasPostalAddress = (value: unknown): boolean =>
  ([] as unknown[]).concat(value ?? []).some((entry) => {
    if (typeof entry === "string") return Boolean(entry.trim());
    if (!entry || typeof entry !== "object") return false;
    const record = entry as Record<string, unknown>;
    return ADDRESS_KEYS.some((key) => typeof record[key] === "string" && Boolean(record[key].trim()));
  });

const hasOpeningHours = (it: Record<string, unknown>): boolean =>
  ([] as unknown[]).concat(it.openingHours ?? []).some((v) => typeof v === "string" && Boolean(v.trim())) ||
  ([] as unknown[]).concat(it.openingHoursSpecification ?? []).some((v) => v !== null && typeof v === "object" && Object.keys(v).length > 0);

function parseJsonLd(html: string): JsonLdItem[] {
  const out: JsonLdItem[] = [];
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const data: unknown = JSON.parse(m[1].trim());
      const roots = Array.isArray(data) ? data : [data];
      const items = roots.flatMap((d) => (d && typeof d === "object" && "@graph" in d ? (d as { "@graph": unknown[] })["@graph"] : [d]));
      for (const raw of items) {
        const it = (raw ?? {}) as Record<string, unknown>;
        out.push({
          type: ([] as unknown[]).concat(it["@type"] ?? "?").join(","),
          id: typeof it["@id"] === "string" ? it["@id"] : null,
          telephone: firstString(it.telephone),
          hasAddress: hasPostalAddress(it.address),
          hasOpeningHours: hasOpeningHours(it),
          hasRating: Boolean(it.aggregateRating || it.review),
          sameAs: ([] as unknown[]).concat(it.sameAs ?? []).filter((link) => typeof link === "string" && /^https?:\/\/\S+$/i.test(link.trim())).length,
          hasDate: [it.datePublished, it.dateModified].some(hasDate),
          hasAuthor: ([] as unknown[]).concat(it.author ?? []).some((author) =>
            typeof author === "string" ? Boolean(author.trim()) : author !== null && typeof author === "object" &&
              Object.entries(author).some(([key, value]) => (key === "name" || key === "@id" || key === "url") && typeof value === "string" && Boolean(value.trim()))),
        });
      }
    } catch (e) {
      out.push({ error: `invalid JSON: ${(e as Error).message.slice(0, 80)}` });
    }
  }
  return out;
}

const hasDate = (value: unknown): boolean =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value.trim()) && Number.isFinite(Date.parse(value.trim()));

export function blocksSnippets(value: string | null, header = false): boolean {
  let agent = "";
  return (value ?? "").split(/[,;]/).some((part) => {
    const selector = header && /^\s*([\w-]+)\s*:\s*/.exec(part);
    if (selector && !/^(?:unavailable_after|max-(?:snippet|image-preview|video-preview))$/i.test(selector[1])) {
      agent = selector[1].toLowerCase();
      part = part.slice(selector[0].length);
    }
    return (!agent || agent === "googlebot") && /(?:^|\s)(nosnippet|max-snippet\s*:\s*0)(?=$|\s)/i.test(part);
  });
}

/** Count text within Google's supported data-nosnippet elements, including nested elements once. */
function noSnippetWords(body: string): number {
  const starts: { tag: string; excluded: boolean }[] = [];
  let excluded = 0;
  let previous = 0;
  let words = 0;
  for (const match of body.matchAll(/<(\/?)(span|div|section)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
    if (excluded) words += countWords(clean(body.slice(previous, match.index)));
    previous = match.index + match[0].length;
    const tag = match[2].toLowerCase();
    if (!match[1]) {
      const hidden = Object.hasOwn(attrs(match[0]), "data-nosnippet");
      starts.push({ tag, excluded: hidden });
      if (hidden) excluded++;
      continue;
    }
    const opening = starts.at(-1);
    if (opening?.tag === tag && starts.pop()?.excluded) excluded--;
  }
  return words + (excluded ? countWords(clean(body.slice(previous))) : 0);
}

export function parsePage(url: string, html: string, { origin, phonePrefix }: { origin: string; phonePrefix?: string }): PageData {
  const head = html.match(/<head\b[\s\S]*?<\/head>/i)?.[0] ?? html;
  const metas = tags(head, "meta");
  const links = tags(head, "link");
  const meta = (key: string): string | null =>
    metas.find((m) => (m.name || m.property || "").toLowerCase() === key)?.content ?? null;

  const title = clean(head.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "") || null;
  const canonical = links.find((l) => (l.rel || "").toLowerCase().split(/\s+/).includes("canonical"))?.href ?? null;
  const hreflang = links.filter((l) => l.hreflang).map((l) => `${l.hreflang} → ${l.href}`);
  const icon = links.some((l) => /(^|\s)icon(\s|$)/i.test(l.rel || ""));
  const lang = attrs(html.match(/<html\b[^>]*>/i)?.[0] ?? "<html>").lang || null;

  const body = mainHtml(html);
  const text = clean(body);
  const jsonld = parseJsonLd(html);
  const citations = [...tags(body, "blockquote"), ...tags(body, "q")].filter((tag) => Object.hasOwn(tag, "cite"));
  const invalidCitationLinks = citations.filter(({ cite }) => {
    try { return !cite.trim() || !/^https?:$/.test(new URL(cite, url).protocol); }
    catch { return true; }
  }).length;
  const headings = [...stripNoise(html).matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)].map((m) => ({
    level: Number(m[1]),
    text: clean(m[2]),
  }));
  const questionHeadings = headings.filter((h) => h.level > 1 && /\?\s*$/.test(h.text)).map((h) => h.text);
  const skipped = headings.findIndex((h, i) => i > 0 && h.level > headings[i - 1].level + 1);

  // Answer blocks: the first paragraph after each H2/H3. 40-60 words can be quoted on its own.
  const blocks: { heading: string; words: number }[] = [];
  for (const sec of body.split(/<h[23]\b[^>]*>/i).slice(1)) {
    const heading = clean(sec.split(/<\/h[23]>/i)[0]);
    const p = sec.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1];
    if (p) blocks.push({ heading, words: countWords(clean(p)) });
  }
  const answerBlocks = blocks.filter((b) => b.words >= 40 && b.words <= 60).length;
  const nearAnswerBlocks = blocks.filter((b) => (b.words >= 25 && b.words < 40) || (b.words > 60 && b.words <= 90)).length;

  const imgs = tags(stripNoise(html), "img");
  const imgNoAlt = imgs.filter((i) => !("alt" in i)).map((i) => i.src || i["data-src"] || "?");

  const anchors = tags(html, "a").map((a) => a.href).filter(Boolean);
  const tel = [...new Set(anchors.filter((h) => /^tel:/i.test(h)).map((h) => normPhone(h.slice(4), phonePrefix)))];
  const mail = [...new Set(anchors.filter((h) => /^mailto:/i.test(h)).map((h) => h.slice(7).split("?")[0].toLowerCase()))];
  const whatsapp = anchors.some((h) => /wa\.me|api\.whatsapp\.com/i.test(h));
  const internal = new Set<string>();
  for (const h of anchors) {
    try {
      const u = new URL(h, url);
      if (u.origin === origin && !ASSET.test(u.pathname)) {
        u.hash = "";
        internal.add(u.href);
      }
    } catch {
      // not a URL
    }
  }

  const hasArticleLd = jsonld.some((item) => /(?:^|[,/#])(?:[\w]*Article|BlogPosting|LiveBlogPosting|Report)(?:,|$)/i.test(item.type ?? ""));
  const hasCollectionLd = jsonld.some((item) => /(?:^|[,/#])(?:CollectionPage|SearchResultsPage)(?:,|$)/i.test(item.type ?? ""));
  const hasItemListLd = jsonld.some((item) => /(?:^|[,/#])ItemList(?:,|$)/i.test(item.type ?? ""));
  const articleOpenCount = (body.match(/<article\b/gi) ?? []).length;
  let hasDominantArticle = false;
  if (articleOpenCount >= 2) {
    const articleWordCounts = (body.match(/<article\b[\s\S]*?<\/article>/gi) ?? []).map((block) => countWords(clean(block)));
    const maxArticleWords = Math.max(0, ...articleWordCounts);
    const totalArticleWords = articleWordCounts.reduce((sum, n) => sum + n, 0);
    hasDominantArticle = maxArticleWords >= 150 && totalArticleWords > 0 && maxArticleWords / totalArticleWords >= 0.6;
  }
  const manyArticleCards = articleOpenCount >= 2 && !hasDominantArticle;
  const linkedInHeading = (body.match(/<h[2-4]\b[^>]*>\s*<a\b[^>]*\bhref\s*=\s*(?:"(?!#)[^"]+"|'(?!#)[^']+'|(?!#)[^\s>]+)/gi) ?? []).length;
  const headingInLink = (body.match(/<a\b[^>]*\bhref\s*=\s*(?:"(?!#)[^"]+"|'(?!#)[^']+'|(?!#)[^\s>]+)[^>]*>(?:(?!<\/a>)[\s\S])*?<h[2-4]\b/gi) ?? []).length;
  const linkedCardHeadings = linkedInHeading + headingInLink;
  const totalSubHeadings = (body.match(/<h[2-4]\b/gi) ?? []).length;
  const manyTeaserCards = linkedCardHeadings >= 5 && totalSubHeadings > 0 && linkedCardHeadings / totalSubHeadings >= 0.5;
  const listing = hasCollectionLd || (hasItemListLd && !hasArticleLd) || manyArticleCards || (manyTeaserCards && !hasArticleLd);
  const article = !isHomePath(url, lang) && !listing && (
    hasArticleLd || meta("og:type")?.toLowerCase() === "article" || articleOpenCount === 1 || hasDominantArticle
  );

  return {
    title,
    titleLen: title?.length ?? 0,
    description: meta("description"),
    descriptionLen: meta("description")?.length ?? 0,
    canonical,
    robots: meta("robots"),
    viewport: Boolean(meta("viewport")),
    lang,
    icon,
    hreflang,
    alternates: hreflangFromHead(head),
    og: { title: meta("og:title"), description: meta("og:description"), url: meta("og:url"), image: meta("og:image") },
    twitterCard: meta("twitter:card"),
    h1: headings.filter((h) => h.level === 1).map((h) => h.text),
    outline: headings.filter((h) => h.level <= 3).map((h) => `${"  ".repeat(h.level - 1)}H${h.level} ${h.text}`),
    questionHeadings,
    answerBlocks,
    nearAnswerBlocks,
    blocksMeasured: blocks.length,
    words: countWords(text),
    scripts: (html.match(/<script\b/gi) || []).length,
    imgCount: imgs.length,
    imgNoAlt,
    jsonld,
    tel,
    mail,
    whatsapp,
    internal: [...internal],
    contentSignals: {
      snippetRestricted: metas.some(({ name, content }) => /^(robots|googlebot)$/i.test(name ?? "") && blocksSnippets(content ?? null)),
      noSnippetWords: noSnippetWords(body),
      headingSkip: skipped === -1 ? null : `H${headings[skipped - 1].level} to H${headings[skipped].level}`,
      article,
      listing,
      dated: jsonld.some((item) => item.hasDate) || tags(body, "time").some(({ datetime }) => hasDate(datetime)),
      attributed: jsonld.some((item) => item.hasAuthor) || /<a\b[^>]*\brel\s*=\s*(?:"[^"]*\bauthor\b[^"]*"|'[^']*\bauthor\b[^']*'|author(?=[\s>]))/i.test(body) ||
        /<([a-z][\w-]*)\b[^>]*\bclass\s*=\s*["'][^"']*\bbyline\b[^"']*["'][^>]*>\s*[^<\s]/i.test(body) ||
        /\S/.test(meta("author") ?? ""),
      hasListOrTable: /<(?:ul|ol|dl|table)\b[^>]*>[\s\S]*?<(?:li|dt|tr)\b/i.test(body),
      citationLinks: citations.length,
      invalidCitationLinks,
    },
  };
}
