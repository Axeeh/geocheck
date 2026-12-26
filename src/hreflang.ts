/**
 * Language versions declared with hreflang, in the page head, in an HTTP Link
 * header or in the sitemap. The three are equivalent, so they are read
 * together. Pure functions: `audit.ts` does the fetching.
 *
 * The rules follow Google's documentation:
 * https://developers.google.com/search/docs/specialty/international/localized-versions
 */
import { attrs, stripNoise, tags } from "./html.js";
import type { HreflangLink, Issue, PageResult, Severity } from "./types.js";

type OkPage = Extract<PageResult, { ok: true }>;

/** ISO 639-1, plus the withdrawn codes "in", "iw" and "ji" that browsers and engines still read. */
const LANGUAGES = new Set(("aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu " +
  "fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky " +
  "la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw " +
  "sa sc sd se sg sh si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu in iw ji").split(" "));

/** ISO 3166-1 alpha-2, officially assigned codes. */
const REGIONS = new Set(("AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ " +
  "DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP " +
  "KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM " +
  "PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ " +
  "UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW").split(" "));

const X_DEFAULT = "x-default";
const SCRIPTS = new Intl.DisplayNames("en", { type: "script", fallback: "none" });

/** Why a value is not a code Google supports, with a suggestion when there is an obvious one; null when it is fine. */
export function hreflangProblem(value: string): string | null {
  const code = value.trim();
  if (code.toLowerCase() === X_DEFAULT) return null;
  const quoted = `"${code}"`;
  const suggest = (raw: string): string => {
    try {
      const fixed = Intl.getCanonicalLocales(raw)[0];
      return fixed.toLowerCase() !== code.toLowerCase() && hreflangProblem(fixed) === null ? `, use "${fixed}"` : "";
    } catch { return ""; }
  };
  if (code.includes("_")) return `${quoted} uses an underscore${suggest(code.replace(/_/g, "-"))}`;
  const m = /^([a-z]{2,3})(?:-([a-z]{4}))?(?:-([a-z]{2}|\d{3}))?$/i.exec(code);
  if (!m) return `${quoted} is not a language or language-region code`;
  if (!LANGUAGES.has(m[1].toLowerCase())) return `${quoted} does not start with a two-letter ISO 639-1 language code${suggest(code)}`;
  if (m[2]) {
    const script = m[2][0].toUpperCase() + m[2].slice(1).toLowerCase();
    if (!SCRIPTS.of(script)) return `${quoted} has an unrecognized ISO 15924 script code`;
  }
  if (m[3] && !REGIONS.has(m[3].toUpperCase())) return `${quoted} has a region that is not an ISO 3166-1 alpha-2 country code${suggest(code)}`;
  return null;
}

const isAlternate = (a: Record<string, string>): boolean =>
  (a.rel ?? "").toLowerCase().split(/\s+/).includes("alternate") && a.hreflang !== undefined && (!a.type || /html/i.test(a.type));

export function hreflangFromHead(head: string): HreflangLink[] {
  return tags(stripNoise(head), "link").filter(isAlternate).map((a) => ({ hreflang: a.hreflang, href: a.href ?? "", source: "html" }));
}

export function hreflangFromHeader(link: string | null | undefined): HreflangLink[] {
  const out: HreflangLink[] = [];
  for (const m of (link ?? "").matchAll(/<([^>]*)>((?:\s*;\s*[\w*-]+\s*(?:=\s*(?:"[^"]*"|[^",;\s]*))?)*)/g)) {
    const a = attrs(`<link ${m[2].replace(/;/g, " ")}>`);
    if (isAlternate(a)) out.push({ hreflang: a.hreflang, href: m[1].trim(), source: "header" });
  }
  return out;
}

/** hreflang annotations of a sitemap, by the <loc> they belong to. */
export function hreflangFromSitemap(xml: string, decode: (s: string) => string): Map<string, HreflangLink[]> {
  const out = new Map<string, HreflangLink[]>();
  if (!/hreflang/i.test(xml)) return out;
  for (const [, block] of xml.replace(/<!--[\s\S]*?-->/g, " ").matchAll(/<url\b[^>]*>([\s\S]*?)<\/url>/gi)) {
    const loc = block.match(/<loc>\s*([^<\s]+)\s*<\/loc>/i)?.[1];
    if (!loc) continue;
    const links = (block.match(/<(?:[\w-]+:)?link\b[^>]*>/gi) ?? []).map((t) => attrs(t.replace(/^<[\w:-]+/, "<link"))).filter(isAlternate)
      .map((a): HreflangLink => ({ hreflang: a.hreflang, href: a.href ?? "", source: "sitemap" }));
    if (links.length) out.set(decode(loc), [...(out.get(decode(loc)) ?? []), ...links]);
  }
  return out;
}

/** The same page whatever the fragment, a trailing slash, "/index.html" or percent-encoding. */
export function urlKey(url: string): string {
  try {
    const u = new URL(url);
    u.hash = "";
    let path = u.pathname;
    try { path = decodeURI(path); } catch { /* keep it encoded */ }
    return u.origin + path.replace(/\/index\.html?$/i, "/").replace(/\/$/, "") + u.search;
  } catch { return url; }
}

/** An alternate as an absolute URL, or null when it is not an HTTP(S) address. */
export function alternateUrl(href: string, base: string): string | null {
  if (!href.trim()) return null;
  try {
    const u = new URL(href.trim(), base);
    u.hash = "";
    return /^https?:$/.test(u.protocol) ? u.href : null;
  } catch { return null; }
}

/** What was measured on a language version. Status 0: no answer, so nothing is concluded about it. */
export interface HreflangTarget {
  status: number;
  finalUrl: string;
  noindex: boolean;
  /** Its own annotations; null when they could not be read. */
  alternates: HreflangLink[] | null;
}

export interface HreflangContext {
  /** Maps a declared URL to the one audited (a dev server stands in for the public site). */
  localize?: (url: string) => string;
  /** Targets by exact absolute URL without its fragment. A missing one was not checked. */
  targets: Map<string, HreflangTarget>;
}

/** Norwegian has a macrolanguage code used alongside its written forms. */
const languageOf = (tag: string): string | null => {
  try {
    const language = new Intl.Locale(tag.trim().replace(/_/g, "-")).language;
    return language === "nb" || language === "nn" ? "no" : language;
  } catch { return null; }
};

const some = (items: string[], n = 3): string => items.slice(0, n).join(", ") + (items.length > n ? ` and ${items.length - n} more` : "");

/** Rules for one page's annotations. At most one issue per rule, so a page counts once. */
export function checkHreflang(p: OkPage, where: string, { localize = (u) => u, targets }: HreflangContext): Issue[] {
  const links = p.alternates ?? [];
  if (!links.length) return [];
  const out: Issue[] = [];
  const add = (id: string, severity: Severity, message: string) => out.push({ id, severity, category: "onpage", scope: "page", message, where });

  const badCodes = [...new Set(links.map((l) => hreflangProblem(l.hreflang)).filter((x) => x !== null))];
  if (badCodes.length) add("hreflang-invalid-code", "medium", `hreflang values Google does not support: ${some(badCodes)}`);
  const badUrls = [...new Set(links.filter((l) => !/^https?:\/\//i.test(l.href.trim()) || !alternateUrl(l.href, p.finalUrl)).map((l) => `${l.hreflang}: "${l.href}"`))];
  if (badUrls.length) add("hreflang-invalid-url", "medium", `hreflang links need a full http(s) URL: ${some(badUrls)}`);

  const versions = links.flatMap((l) => {
    const declared = alternateUrl(l.href, p.finalUrl);
    if (!declared) return [];
    const url = localize(declared);
    return [{ code: l.hreflang.trim().toLowerCase(), url, key: urlKey(url) }];
  });

  const byCode = new Map<string, Map<string, string>>();
  for (const v of versions) byCode.set(v.code, (byCode.get(v.code) ?? new Map<string, string>()).set(v.key, v.url));
  const conflicts = [...byCode].filter(([, urls]) => urls.size > 1).map(([code, urls]) => `${code} points to ${[...urls.values()].slice(0, 2).join(" and ")}`);
  if (conflicts.length) add("hreflang-conflict", "medium", `One hreflang value has several URLs: ${some(conflicts, 2)}`);

  const own = new Set([urlKey(p.url), urlKey(p.finalUrl)]);
  const canonical = p.canonical ? alternateUrl(p.canonical, p.finalUrl) : null;
  const canonicalKey = canonical ? urlKey(localize(canonical)) : null;
  const codesOf = (match: (key: string) => boolean) => versions.filter((v) => v.code !== X_DEFAULT && match(v.key)).map((v) => v.code);
  const ownCodes = codesOf((key) => own.has(key));
  const canonicalCodes = canonicalKey && !own.has(canonicalKey) ? codesOf((key) => key === canonicalKey) : [];
  if (ownCodes.length && canonicalCodes.length && !canonicalCodes.some((c) => ownCodes.includes(c))) {
    add("hreflang-canonical-conflict", "high", `The page is the ${ownCodes[0]} version, but its canonical points to the ${canonicalCodes[0]} version: ${canonical}`);
  }
  // A duplicate can list itself by its canonical address.
  const self = new Set(canonicalKey ? [...own, canonicalKey] : own);
  if (versions.length && !versions.some((v) => self.has(v.key))) add("hreflang-self-missing", "medium", "The hreflang links do not include the page itself");

  const lang = p.lang ? languageOf(p.lang) : null;
  const validOwnCodes = ownCodes.filter((c) => hreflangProblem(c) === null);
  const declaredLanguages = validOwnCodes.map(languageOf);
  if (lang && declaredLanguages.length && !declaredLanguages.includes(lang)) {
    add("hreflang-lang-mismatch", "low", `hreflang says the page is "${validOwnCodes[0]}", but its html lang is "${p.lang}"`);
  }

  const errors: string[] = [], redirects: string[] = [], noindex: string[] = [], noReturn: string[] = [];
  const ownUrls = new Set([alternateUrl(p.url, p.url), alternateUrl(p.finalUrl, p.finalUrl)]);
  const uniqueTargets = new Map<string, (typeof versions)[number]>();
  for (const version of versions) {
    if (ownUrls.has(version.url)) continue;
    const previous = uniqueTargets.get(version.url);
    if (!previous || previous.code === X_DEFAULT) uniqueTargets.set(version.url, version);
  }
  for (const v of uniqueTargets.values()) {
    const t = targets.get(v.url);
    if (!t || t.status === 0) continue;
    if (t.status !== 200) { errors.push(`${v.code} answers ${t.status} (${v.url})`); continue; }
    if (alternateUrl(t.finalUrl, v.url) !== v.url) {
      // Google suggests x-default for home pages that redirect by language.
      if (v.code !== X_DEFAULT) redirects.push(`${v.code} goes to ${t.finalUrl}`);
      continue;
    }
    if (t.noindex) { noindex.push(`${v.code} (${v.url})`); continue; }
    if (t.alternates && !t.alternates.some((l) => { const u = alternateUrl(l.href, t.finalUrl); return u !== null && self.has(urlKey(localize(u))); })) {
      noReturn.push(`${v.code} (${v.url})`);
    }
  }
  if (errors.length) add("hreflang-target-error", "medium", `Language versions that do not answer 200: ${some(errors)}`);
  if (redirects.length) add("hreflang-target-redirect", "low", `Language versions that redirect: ${some(redirects)}`);
  if (noindex.length) add("hreflang-target-noindex", "medium", `Language versions that ask not to be indexed: ${some(noindex)}`);
  if (noReturn.length) add("hreflang-no-return", "medium", `Language versions that do not link back to this page: ${some(noReturn)}`);
  return out;
}

/** Languages the pages declare in <html lang>, without regions. */
export function pageLanguages(pages: Pick<OkPage, "lang">[]): string[] {
  return [...new Set(pages.map((p) => (p.lang ? languageOf(p.lang) : null)).filter((l): l is string => l !== null && l !== "und"))].sort();
}

/** Several languages and no annotation anywhere. The caller makes sure every source was readable. */
export function checkHreflangMissing(indexable: OkPage[]): Issue[] {
  const languages = pageLanguages(indexable);
  if (languages.length < 2 || indexable.some((p) => p.alternates?.length)) return [];
  return [{ id: "hreflang-missing", severity: "low", category: "onpage", scope: "site", where: "hreflang",
    message: `Audited pages declare ${languages.length} languages (${languages.join(", ")}) but no hreflang links between versions of the same page` }];
}
