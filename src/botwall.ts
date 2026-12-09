/**
 * Bot protection (WAF or bot manager) answering in place of the page.
 *
 * A challenge or block page says nothing about the site itself: the real page
 * was never seen. Callers treat such an answer as "not measured", never as a
 * broken page, a missing redirect or a sitemap error. Pure: headers and body
 * only, no network.
 */

/** Statuses a bot manager uses for a challenge or a block. 202 is AWS WAF's challenge. */
const WALL_STATUSES = new Set([202, 401, 403, 405, 429, 503]);
/**
 * Vendor headers ride on every response through that CDN or WAF, including a real
 * outage or maintenance page. They only identify a wall on these block statuses; a
 * 503 needs the challenge page itself (or an explicit challenge header).
 */
const BLOCK_STATUSES = new Set([202, 401, 403, 405, 429]);

interface Signature {
  vendor: string;
  header?: (h: Headers) => boolean;
  body?: RegExp;
}

const has = (name: string, value?: RegExp) => (h: Headers): boolean => {
  const v = h.get(name);
  return v !== null && (!value || value.test(v));
};

const SIGNATURES: Signature[] = [
  { vendor: "DataDome", header: (h) => has("x-datadome")(h) || has("server", /datadome/i)(h), body: /captcha-delivery\.com|var dd=\{['"]rt['"]/i },
  // Cloudflare marks every challenge with cf-mitigated; the body check covers older setups.
  // Its ordinary error pages (cf-error-details, 52x) are real outages, not walls.
  { vendor: "Cloudflare", header: has("cf-mitigated", /challenge/i), body: /<title>Just a moment\.\.\.<\/title>|\/cdn-cgi\/challenge-platform\/|Attention Required! \| Cloudflare|Sorry, you have been blocked/i },
  { vendor: "Vercel", header: has("x-vercel-mitigated", /challenge|deny/i) },
  { vendor: "AWS WAF", header: has("x-amzn-waf-action"), body: /awswaf\.com|AwsWafIntegration/i },
  { vendor: "Akamai", body: /<title>Access Denied<\/title>[\s\S]{0,800}Reference|errors\.edgesuite\.net|bm-verify/i },
  { vendor: "HUMAN (PerimeterX)", body: /px-captcha|_pxAppId|perimeterx/i },
  // x-iinfo is on every Imperva response, so only the block page body identifies a wall.
  { vendor: "Imperva", body: /_Incapsula_Resource|Incapsula incident/i },
  { vendor: "Sucuri", header: has("x-sucuri-block"), body: /Sucuri WebSite Firewall/i },
  { vendor: "Kasada", header: has("x-kpsdk-ct"), body: /ips\.js\?|KPSDK/i },
];

export interface WallAnswer {
  status: number;
  headers?: Headers;
  body?: string;
}

/** The vendor name when a bot-protection layer answered instead of the page, otherwise null. */
export function detectBotWall({ status, headers, body = "" }: WallAnswer): string | null {
  const challengeHeader = headers && (has("cf-mitigated", /challenge/i)(headers) || has("x-vercel-mitigated", /challenge/i)(headers));
  if (!WALL_STATUSES.has(status) && !challengeHeader) return null;
  const head = body.slice(0, 8000);
  const headersCount = BLOCK_STATUSES.has(status) || Boolean(challengeHeader);
  for (const s of SIGNATURES) {
    if ((headersCount && headers && s.header?.(headers)) || (head && s.body?.test(head))) return s.vendor;
  }
  // A rate limit is not a vendor, but it is just as much "not measured".
  return status === 429 ? "rate limit" : null;
}
