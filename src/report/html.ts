import type { AuditResult, Issue } from "../types.js";
import { llmsMeasured } from "../checks.js";
import { CATEGORIES } from "../score.js";
import { CATEGORY_LABEL } from "./labels.js";

const escape = (value: unknown): string => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const link = (url: string): string => {
  try {
    const parsed = new URL(url);
    if (/^https?:$/.test(parsed.protocol)) return `<a href="${escape(parsed.href)}" target="_blank" rel="noopener noreferrer">${escape(url)}</a>`;
  } catch { /* Show malformed URLs as text, never as executable links. */ }
  return escape(url);
};
const finding = (i: Issue) => `<span class="severity ${escape(i.severity)}">${escape(i.severity)}</span> <strong>${escape(i.message)}</strong><p class="location">${escape(i.where || "Site-wide")} · <code>${escape(i.id)}</code></p>`;

/** A self-contained report. No external requests, fonts, or untrusted inline scripts. */
export function formatHtml(result: AuditResult): string {
  const { site, pages, issues, score, comparison } = result;
  const coverage = site.coverage;
  const limited = coverage?.truncated || coverage?.sitemapTruncated;
  const delta = comparison?.scoreDelta.overall ?? 0;
  const changes = comparison ? `<section aria-labelledby="changes"><h2 id="changes">Changes since ${escape(comparison.before.date)}</h2>
<p>Score change: <strong>${delta >= 0 ? "+" : ""}${delta}</strong>. ${comparison.added.length} new, ${comparison.resolved.length} resolved, ${comparison.changed.length} changed, ${comparison.unverified.length} unverified, and ${comparison.unchanged.length} unchanged findings.</p>
${comparison.warnings.map((w) => `<p class="notice">${escape(w)}</p>`).join("")}
${([ ["New", comparison.added], ["Resolved", comparison.resolved], ["Unverified", comparison.unverified] ] as [string, Issue[]][]).filter(([, list]) => list.length).map(([label, list]) => `<h3>${label}</h3><ul class="findings">${list.map((i) => `<li>${finding(i)}</li>`).join("")}</ul>`).join("")}
${comparison.changed.length ? `<h3>Changed</h3><ul class="findings">${comparison.changed.map((c) => `<li>${finding(c.after)}<p>Previously: [${escape(c.before.severity)}] ${escape(c.before.message)}</p></li>`).join("")}</ul>` : ""}</section>` : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer"><title>geocheck report: ${escape(site.start)}</title>
<style>
:root{color-scheme:light;--paper:#fafaf7;--ink:#18231e;--muted:#4e5c54;--line:#c8d0c9;--accent:#185c3e;--high:#8a2525;--medium:#735011;--low:#20577c;--info:#4e5c54;--panel:#edf1eb;--white:#fff;--space:1.5rem}

*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:1rem/1.65 system-ui,sans-serif}
main{max-width:68rem;margin:auto;padding:2rem 1.25rem 4rem}
h1,h2,h3{line-height:1.2;text-wrap:balance}
h1{font:700 clamp(2.3rem,6vw,4rem)/1.1 Georgia,serif;margin:0 0 1rem}
h2{font:700 1.8rem/1.2 Georgia,serif;margin:0 0 1rem}
h3{font-size:1.15rem;margin:1.5rem 0 .75rem}
p{max-width:72ch;margin:.5rem 0 1rem}
a{color:var(--accent);text-underline-offset:.2em;overflow-wrap:anywhere}
a:hover{color:var(--ink)}
a:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
::selection{background:var(--accent);color:var(--white)}
header{border-bottom:2px solid var(--ink);padding-bottom:var(--space)}
header p{overflow-wrap:anywhere}
section{padding-top:2.5rem}
.meta,.location{color:var(--muted)}
.notice{background:var(--panel);padding:1rem}
.scoreline{font-size:1.2rem}
.scoreline strong{font-variant-numeric:tabular-nums}
.scores{list-style:none;padding:0;margin:1rem 0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 var(--space)}
.scores li{display:flex;justify-content:space-between;border-bottom:1px solid var(--line);padding:.75rem 0;gap:.75rem}
.scores b{font-variant-numeric:tabular-nums}
code{font-size:.9em;overflow-wrap:anywhere}
table{width:100%;border-collapse:collapse}
th,td{text-align:left;vertical-align:top;padding:.75rem .5rem;border-bottom:1px solid var(--line);overflow-wrap:anywhere}
th{font-weight:650}
caption{text-align:left;color:var(--muted);margin-bottom:.5rem}
.botname{width:30%}
.filters{display:flex;flex-wrap:wrap;gap:1rem;margin:1.5rem 0}
.filters label{display:block;color:var(--muted);margin-bottom:.25rem}
.filters>div{flex:1;min-width:10rem}
select,input{width:100%;min-height:44px;background:var(--white);border:1px solid var(--line);border-radius:4px;color:var(--ink);font:inherit;padding:.5rem}
select{cursor:pointer}
.findings{list-style:none;padding:0;margin:0}
.findings li{padding:1.25rem 0;border-top:1px solid var(--line);overflow-wrap:anywhere}
.findings strong{font-weight:600}
.location{margin:.5rem 0 0;font-size:1rem}
.severity{text-transform:uppercase;font-size:.8rem;font-weight:750;letter-spacing:.025em;margin-right:.5rem}
.high{color:var(--high)}
.medium{color:var(--medium)}
.low{color:var(--low)}
.info{color:var(--info)}
.page-list{list-style:none;margin:0;padding:0}
.page-list li{padding:1rem 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere}
.page-list p{margin:.25rem 0;color:var(--muted)}
footer{margin-top:3rem;padding-top:1rem;border-top:2px solid var(--ink);color:var(--muted)}
[hidden]{display:none!important}
@media(max-width:40rem){.scores{grid-template-columns:1fr}
main{padding:1.5rem 1rem 3rem}
th,td{padding:.65rem .25rem;font-size:1rem}
.botname{width:auto}
.bot-group{display:none}
}
@media print{body{background:var(--white)}
main{max-width:none;padding:0}
.filters,.interactive{display:none}
h2,h3{break-after:avoid}
.findings li,.page-list li{break-inside:avoid}
a{color:var(--ink)}
}

</style></head><body><main>
<header><h1>geocheck report</h1><p>${link(site.start)}</p><p class="meta">${escape(site.date)} · ${pages.length} pages audited · ${site.sitemap.count} URLs in sitemap</p></header>
<section aria-labelledby="overview"><h2 id="overview">Audit overview</h2><p class="scoreline">Overall score: <strong>${score.overall}/100</strong></p><ul class="scores">${CATEGORIES.map((c) => `<li><span>${CATEGORY_LABEL[c]}</span><b>${score.categories[c] === null ? "not measured" : `${score.categories[c]}/100`}</b></li>`).join("")}</ul>
<p>The score summarizes the checks performed. It does not measure search rankings or prove that an AI engine cites this site.</p>
${limited ? `<p class="notice">Coverage is limited. ${coverage!.audited} pages audited from ${coverage!.discovered} discovered URLs; ${coverage!.sitemapChecked} sitemap URLs status-checked. A page absent from this report was not necessarily checked.</p>` : ""}
<p class="meta">Pages discovered from ${site.sitemap.crawled ? "internal links (no usable sitemap)" : "the sitemap and internal links"}. The audit does not render JavaScript.</p></section>
${changes}
<section aria-labelledby="issues"><h2 id="issues">Findings (${issues.length})</h2>
<div class="filters" hidden><div><label for="severity">Severity</label><select id="severity"><option value="all">All severities</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option><option value="info">Info</option></select></div><div><label for="category">Category</label><select id="category"><option value="all">All categories</option>${CATEGORIES.map((c) => `<option value="${c}">${CATEGORY_LABEL[c]}</option>`).join("")}</select></div><div><label for="query">Find a page or issue</label><input id="query" type="search" placeholder="Search findings"></div></div>
<p id="count" class="interactive" aria-live="polite">${issues.length} findings shown</p><ul id="findings" class="findings">${issues.map((i) => `<li data-severity="${escape(i.severity)}" data-category="${escape(i.category)}">${finding(i)}<p class="meta">${CATEGORY_LABEL[i.category]}</p></li>`).join("")}</ul><p id="empty" ${issues.length ? "hidden" : ""}>${issues.length ? "No findings match these filters." : "No issues measured."}</p></section>
<section aria-labelledby="evidence"><h2 id="evidence">Site evidence</h2><p>Home: HTTP ${site.home.status}, ${site.home.ms} ms, ${site.home.kb} KB.</p>${site.redirectedFrom ? `<p>Requested address: ${escape(site.redirectedFrom)}. The final host was audited.</p>` : ""}<p>robots.txt: ${escape(site.robots.note ?? site.robots.status)}.</p><p>llms.txt: ${!llmsMeasured(site.llmsTxt) ? "not measured" : site.llmsTxt.present ? "present" : "absent"}. This file is not a requirement for appearing in AI answers.</p><p>${site.geo.questionHeadings} question headings and ${site.geo.answerBlocks} paragraphs of 40–60 words measured. These are content heuristics, not citation guarantees.</p>
${site.pageSpeed ? `<p>PageSpeed mobile: ${escape(site.pageSpeed.error ?? `${site.pageSpeed.performance}/100, LCP ${site.pageSpeed.lcp ?? "not measured"}`)}</p>` : ""}
<table><caption>Declared crawler rules, not a live test of access by these bots</caption><thead><tr><th class="botname" scope="col">Crawler</th><th scope="col">Purpose</th><th scope="col">Status</th><th class="bot-group" scope="col">Rule group</th></tr></thead><tbody>${site.bots.map((b) => `<tr><th scope="row">${escape(b.name)}</th><td>${escape(b.kind)}</td><td>${escape(b.status)}</td><td class="bot-group">${escape(b.group)}</td></tr>`).join("")}</tbody></table></section>
<section aria-labelledby="pages"><h2 id="pages">Audited pages</h2><ul class="page-list">${pages.map((p) => `<li>${link(p.url)}${p.ok ? `<p>HTTP ${p.status} · ${p.words} words · ${p.imgNoAlt.length}/${p.imgCount} images without alt · ${p.inSitemap === undefined ? "sitemap membership not recorded" : p.inSitemap ? "in sitemap" : "outside sitemap"}</p><p>${escape(p.title || "No title")}</p><p>Canonical: ${p.canonical ? escape(p.canonical) : "missing"}</p>` : `<p>Not parsed: ${escape(p.error ?? `HTTP ${p.status}`)}</p>`}</li>`).join("")}</ul></section>
<footer><p>Generated by geocheck. Findings describe the sampled pages and responses at the time of this audit. User-triggered fetch rules and training opt-outs are kept separate from search crawler restrictions.</p></footer>
</main><script>
(() => {
  const severity = document.getElementById('severity');
  const category = document.getElementById('category');
  const query = document.getElementById('query');
  const rows = Array.from(document.querySelectorAll('#findings > li'));
  document.querySelector('.filters').hidden = false;
  const update = () => {
    let count = 0;
    const text = query.value.toLowerCase().trim();
    for (const row of rows) {
      row.hidden = (severity.value !== 'all' && row.dataset.severity !== severity.value) ||
        (category.value !== 'all' && row.dataset.category !== category.value) ||
        !row.textContent.toLowerCase().includes(text);
      if (!row.hidden) count++;
    }
    document.getElementById('count').textContent = count + ' findings shown';
    document.getElementById('empty').hidden = count !== 0;
  };
  severity.addEventListener('change', update);
  category.addEventListener('change', update);
  query.addEventListener('input', update);
})();
</script></body></html>`;
}
