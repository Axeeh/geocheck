import { describe, expect, it } from "vitest";
import { callingCode, decode, isHomePath, mainHtml, normPhone, parsePage, samePhone } from "../src/html.js";

const origin = "https://example.com";
const answer = "A sourdough loaf takes about twenty hours from the first mix to the moment it leaves the oven, and most of that time it simply rests. " +
  "We mix in the afternoon, let the dough rise slowly overnight in the cold, shape it before dawn and bake it just in time for opening.";

const html = `<!doctype html><html lang="it"><head>
<title>Panetteria a Riverside &amp; dintorni</title>
<meta name="description" content="Pane fatto a mano.">
<link rel="canonical" href="https://example.com/">
<meta property="og:image" content="/og.jpg">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[
  {"@type":"LocalBusiness","@id":"https://example.com/#biz","telephone":"0123 456789","sameAs":["https://instagram.com/x"]},
  {"@type":"WebSite","@id":"https://example.com/#site"}]}</script>
<script type="application/ld+json">{ broken </script>
</head><body>
<nav><a href="/about">About</a><a href="https://other.com/">Out</a></nav>
<main>
<h1>Panetteria</h1>
<h2>How long does it take to make sourdough bread?</h2>
<p>${answer}</p>
<img src="/a.jpg" alt="Loaves cooling on a rack"><img src="/b.jpg">
<a href="tel:+39 0123 456789">Call</a><a href="mailto:Info@Example.com?subject=hi">Mail</a>
<a href="https://wa.me/39333">WhatsApp</a><a href="/brochure.pdf">PDF</a><a href="/contact#form">Contact</a>
</main></body></html>`;

describe("parsePage", () => {
  const p = parsePage(`${origin}/`, html, { origin, phonePrefix: "+39" });

  it("reads the head", () => {
    expect(p.title).toBe("Panetteria a Riverside & dintorni");
    expect(p.description).toBe("Pane fatto a mano.");
    expect(p.canonical).toBe("https://example.com/");
    expect(p.lang).toBe("it");
    expect(p.og.image).toBe("/og.jpg");
    expect(p.viewport).toBe(false);
  });

  it("finds headings, question headings and answer blocks", () => {
    expect(p.h1).toEqual(["Panetteria"]);
    expect(p.questionHeadings).toEqual(["How long does it take to make sourdough bread?"]);
    expect(p.answerBlocks).toBe(1);
  });

  it("reads JSON-LD graphs and reports broken blocks", () => {
    const biz = p.jsonld.find((j) => j.type === "LocalBusiness");
    expect(biz).toMatchObject({ id: "https://example.com/#biz", telephone: "0123 456789", sameAs: 1 });
    expect(p.jsonld.some((j) => j.error?.startsWith("invalid JSON"))).toBe(true);
  });

  it("collects contacts and internal links", () => {
    expect(p.tel).toEqual(["+390123456789"]);
    expect(p.mail).toEqual(["info@example.com"]);
    expect(p.whatsapp).toBe(true);
    expect(p.internal).toEqual(["https://example.com/about", "https://example.com/contact"]);
  });

  it("counts images without alt", () => {
    expect(p.imgCount).toBe(2);
    expect(p.imgNoAlt).toEqual(["/b.jpg"]);
  });
});

describe("normPhone", () => {
  it("turns 00 into + and applies the prefix only when asked", () => {
    expect(normPhone("0039 0123 456789")).toBe("+390123456789");
    expect(normPhone("0123-456789")).toBe("0123456789");
    expect(normPhone("0123-456789", "+39")).toBe("+390123456789");
    expect(normPhone("%2B39%20333%201234567")).toBe("+393331234567");
  });

  it("drops the national trunk prefix of the configured country", () => {
    expect(normPhone("020 7946 0000", "+44")).toBe("+442079460000");
    expect(normPhone("030 123456", "+49")).toBe("+4930123456");
    expect(normPhone("03-1234-5678", "+81")).toBe("+81312345678");
    expect(normPhone("0412 345 678", "+61")).toBe("+61412345678");
    expect(normPhone("1-202-555-0100", "+1")).toBe("+12025550100");
    expect(normPhone("(202) 555-0100", "+1")).toBe("+12025550100");
    expect(normPhone("8 (495) 123-45-67", "+7")).toBe("+74951234567");
    expect(normPhone("800 100 0000", "+7")).toBe("+78001000000");
    expect(normPhone("06 1 234 5678", "+36")).toBe("+3612345678");
    expect(normPhone("8 017 123-45-67", "+375")).toBe("+375171234567");
    expect(normPhone("017 1234567", "+375")).toBe("+375171234567");
    expect(normPhone("8 5 123 4567", "+370")).toBe("+37051234567");
    expect(normPhone("800 12345", "+370")).toBe("+37080012345");
  });

  it("keeps the leading 0 where it is part of the number", () => {
    expect(normPhone("02 1234 5678", "+39")).toBe("+390212345678");
    expect(normPhone("0549 123456", "+378")).toBe("+3780549123456");
    expect(normPhone("01 23 45 67 89", "+225")).toBe("+2250123456789");
    expect(normPhone("+225 01 23 45 67 89")).toBe("+2250123456789");
    expect(normPhone("+225 (0)1 23 45 67 89")).toBe("+2250123456789");
    expect(normPhone("+229 01 97 12 34 56")).toBe("+2290197123456");
    expect(normPhone("01 97 12 34 56", "+229")).toBe("+2290197123456");
  });

  it("drops a national (0) right after the calling code and keeps any other 0", () => {
    expect(normPhone("+44 (0)20 7946 0000")).toBe("+442079460000");
    expect(normPhone("+44 020 7946 0000")).toBe("+4402079460000");
    expect(normPhone("0041 (0) 44 123 45 67")).toBe("+41441234567");
    expect(normPhone("+39 (0)2 1234 5678")).toBe("+390212345678");
    expect(normPhone("+44 20 7946 (0)000")).toBe("+442079460000");
    expect(normPhone("(+44) (0)20 7946 0000")).toBe("+442079460000");
    expect(normPhone("+44 ( 0 )20 7946 0000")).toBe("+442079460000");
  });

  it("leaves out extensions, URI parameters and labels", () => {
    expect(normPhone("+1-202-555-0100;ext=12")).toBe("+12025550100");
    expect(normPhone("+1 202 555 0100 ext. 12")).toBe("+12025550100");
    expect(normPhone("+1 202 555 0100x12")).toBe("+12025550100");
    expect(normPhone("Tel. 020 7946 0000", "+44")).toBe("+442079460000");
    expect(normPhone("Tel: +1 202 555 0100 office")).toBe("+12025550100");
    expect(normPhone("Тел.: +7 495 123-45-67")).toBe("+74951234567");
    expect(normPhone("هاتف: +971 4 123 4567")).toBe("+97141234567");
  });

  it("keeps the phone-context of a local tel: number", () => {
    expect(normPhone("555-0100;phone-context=+1-202")).toBe("5550100@+1202");
    expect(normPhone("555-0100;phone-context=Example.COM")).toBe("5550100@example.com");
    expect(normPhone(normPhone("555-0100;phone-context=+1-202"))).toBe("5550100@+1202");
    expect(normPhone("555-0100;phone-context=+1-202", "+1")).toBe("5550100@+1202");
    expect(normPhone("020 7946 0000 @office")).toBe("02079460000");
    expect(samePhone("020 7946 0000 @office", "+44 20 7946 0000")).toBe(true);
  });

  it("reads vanity numbers on the keypad", () => {
    expect(normPhone("1-800-FLOWERS")).toBe("18003569377");
    expect(normPhone("1-800-PLUMBER")).not.toBe(normPhone("1-800-FLOWERS"));
    expect(normPhone("020 7946 0000 (office)")).toBe("02079460000");
  });

  it("reads digits of any script", () => {
    expect(normPhone("+٩٧١ ٤ ١٢٣ ٤٥٦٧")).toBe("+97141234567");
    expect(normPhone("۰۲۱ ۱۲۳۴ ۵۶۷۸", "+98")).toBe("+982112345678");
    expect(normPhone("०२२ १२३४ ५६७८", "+91")).toBe("+912212345678");
    expect(normPhone("＋８１ ３ １２３４ ５６７８")).toBe("+81312345678");
    expect(normPhone("21455501⑩")).toBe("21455501");
  });
});

describe("callingCode", () => {
  it("reads one, two or three digit codes", () => {
    expect(callingCode("12025550100")).toBe("1");
    expect(callingCode("74951234567")).toBe("7");
    expect(callingCode("442079460000")).toBe("44");
    expect(callingCode("390212345678")).toBe("39");
    expect(callingCode("2250123456789")).toBe("225");
    expect(callingCode("3780549123456")).toBe("378");
  });
});

describe("samePhone", () => {
  it("matches a national number with its international form without a configured prefix", () => {
    expect(samePhone("020 7946 0000", "+44 20 7946 0000")).toBe(true);
    expect(samePhone("+39 02 1234 5678", "02 1234 5678")).toBe(true);
    expect(samePhone("(202) 555-0100", "+1 202 555 0100")).toBe(true);
    expect(samePhone("01 23 45 67 89", "+225 01 23 45 67 89")).toBe(true);
    expect(samePhone("555-0100;phone-context=+1-202", "555-0100;phone-context=+1-202")).toBe(true);
  });

  it("tells different lines apart", () => {
    expect(samePhone("020 7946 0001", "+44 20 7946 0000")).toBe(false);
    expect(samePhone("+44 20 7946 0000", "+49 20 7946 0000")).toBe(false);
    expect(samePhone("020 7946 0000", "020 7946 0001")).toBe(false);
    expect(samePhone("25550100", "+12025550100")).toBe(false);
    expect(samePhone("+229 01 97 12 34 56", "+229 1 97 12 34 56")).toBe(false);
    expect(samePhone("+44 020 7946 0000", "+44 20 7946 0000")).toBe(false);
    expect(samePhone("555-0100;phone-context=+1-202", "555-0100;phone-context=+1-415")).toBe(false);
    expect(samePhone("555-0100;phone-context=+1-202", "+12025550100")).toBe(false);
    expect(samePhone("12345", "+4412345")).toBe(false);
  });
});

describe("decode", () => {
  it("decodes numeric and named entities", () => {
    expect(decode("&#233;t&eacute; &#x2019; &unknown;")).toBe("été ’ &unknown;");
  });
});

describe("mainHtml", () => {
  it("falls back to chrome-stripped body when <main> is a near-empty shell", () => {
    const doc = `<!doctype html><html lang="en"><head><title>Product Page</title></head><body>
      <header><nav><a href="/">Home</a><a href="/shop">Shop</a></nav></header>
      <main><span class="placeholder"></span></main>
      <section class="product">
        <h1>Artisan Olive Oil</h1>
        <h2>How is this olive oil pressed?</h2>
        <p>${answer}</p>
        <p>${"Cold pressed in small batches from olives harvested in autumn across hillside groves. ".repeat(4)}</p>
        <blockquote cite="https://example.com/harvest">Single-estate harvest.</blockquote>
      </section>
      <footer><p>Footer copyright notice</p></footer>
    </body></html>`;
    const p = parsePage(`${origin}/products/olive-oil`, doc, { origin });
    expect(p.words).toBeGreaterThanOrEqual(80);
    expect(p.answerBlocks).toBe(1);
    expect(p.contentSignals?.citationLinks).toBe(1);
    expect(mainHtml(doc)).not.toContain("Footer copyright notice");
  });

  it("keeps <main> when the page is an actual JS-rendered SPA shell", () => {
    const spa = `<!doctype html><html lang="en"><head><title>App Shell</title></head><body>
      <header><nav>Menu Home Shop Cart</nav></header>
      <main><div id="root"></div></main>
      <div class="banner">Loading application please wait</div>
      <footer>Copyright 2026</footer>
    </body></html>`;
    const p = parsePage(`${origin}/app`, spa, { origin });
    expect(p.words).toBe(0);
  });
});

describe("isHomePath", () => {
  it("recognizes root and locale-only roots without matching content slugs", () => {
    for (const u of [
      "https://example.com/",
      "https://example.com/index.html",
      "https://example.com/en-US/",
      "https://example.com/it/it/",
      "https://example.com/zh-Hans/",
      "https://example.com/es-419/",
    ]) {
      expect(isHomePath(u)).toBe(true);
    }
    // A single short segment is a home page only in the page's own language.
    expect(isHomePath("https://example.com/en/", "en-GB")).toBe(true);
    expect(isHomePath("https://example.com/ja/", "ja")).toBe(true);
    expect(isHomePath("https://example.com/ai/", "en")).toBe(false);
    expect(isHomePath("https://example.com/tv")).toBe(false);
    expect(isHomePath("https://example.com/ch/fr/", "fr")).toBe(true);
    for (const u of [
      "https://example.com/about",
      "https://example.com/en-US/blog/",
      "https://example.com/en-US/404",
      "https://example.com/ai-news",
      "https://example.com/ai",
      "https://example.com/my-post",
      "https://example.com/posts/sourdough",
      "https://example.com/%E8%A8%98%E4%BA%8B/1",
    ]) {
      expect(isHomePath(u)).toBe(false);
    }
  });
});
