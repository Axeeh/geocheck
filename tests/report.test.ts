import { describe, expect, it } from "vitest";
import { runAudit } from "../src/audit.js";
import { compareAudits } from "../src/compare.js";
import { formatHtml } from "../src/report/html.js";
import { formatMarkdown } from "../src/report/markdown.js";
import { formatText } from "../src/report/text.js";
import { fakeFetch, page } from "./helpers.js";

const audit = () => runAudit({ url: "http://localhost:4321", fetch: fakeFetch({ "http://localhost:4321/": page({ canonical: "http://localhost:4321/" }) }) });
describe("shareable reports", () => {
  it("escapes untrusted site content and does not turn unsafe protocols into links", async () => {
    const r = await audit();
    r.site.start = 'javascript:alert("site")';
    r.pages[0].url = 'javascript:alert("page")';
    r.issues[0].message = '</script><script>alert("bad")</script><img src=x onerror=alert(1)>';
    r.issues[0].where = '" onclick="alert(1)';
    const html = formatHtml(r);
    expect(html).not.toContain('<script>alert("bad")');
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('&lt;script&gt;alert(&quot;bad&quot;)');
    expect(html).toContain('&quot; onclick=&quot;alert(1)');
    expect(html.match(/<script>/g)).toHaveLength(1);
    expect(html).not.toMatch(/<script[^>]+src|@import|<link[^>]+stylesheet/);
    expect(html).toContain('label for="severity"');
  });
  it("shows comparison changes and incomplete coverage in all human-readable formats", async () => {
    const before = await audit();
    const after = structuredClone(before);
    after.issues = [];
    after.site.coverage!.truncated = true;
    after.comparison = compareAudits(before, after);
    for (const report of [formatHtml(after), formatMarkdown(after), formatText(after)]) {
      expect(report).toMatch(/[Cc]hanges since/);
      expect(report).toMatch(/[Cc]overage.*limited/);
      expect(report).toContain("unverified");
    }
  });
  it("shows a usable empty state without JavaScript", async () => {
    const r = await audit();
    r.issues = [];
    const html = formatHtml(r);
    expect(html).toContain('<p id="empty" >No issues measured.</p>');
    expect(html).toContain('<div class="filters" hidden>');
  });
});
