// Safe DOM helpers and inline SVG renderers (gauges, sparklines, icons).
// All site-supplied strings are inserted strictly via textContent or safe attributes.

const SVG_NS = "http://www.w3.org/2000/svg";

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === "className") {
        node.className = value;
      } else if (key === "dataset" && typeof value === "object") {
        for (const [dk, dv] of Object.entries(value)) {
          if (dv !== undefined && dv !== null) node.dataset[dk] = String(dv);
        }
      } else if (key.startsWith("on") && typeof value === "function") {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (key === "checked" || key === "disabled" || key === "selected" || key === "open" || key === "hidden") {
        node[key] = Boolean(value);
      } else if (key === "value" && (tag === "input" || tag === "select" || tag === "textarea")) {
        node.value = String(value);
      } else {
        node.setAttribute(key, value === true ? "" : String(value));
      }
    }
  }

  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    if (child instanceof Node) {
      node.appendChild(child);
    } else {
      node.appendChild(document.createTextNode(String(child)));
    }
  }
  return node;
}

export function svgEl(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined) continue;
    node.setAttribute(key, String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    if (child instanceof Node) {
      node.appendChild(child);
    } else {
      node.appendChild(document.createTextNode(String(child)));
    }
  }
  return node;
}

/** Allow only http(s) URLs for clickable links. */
export function safeHttpUrl(url) {
  if (!url) return null;
  try {
    const parsed = new URL(String(url));
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
  } catch {
    // Reject malformed URLs.
  }
  return null;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

/** Saves data as a JSON file from the browser. */
export function downloadJson(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Circular SVG score gauge (0-100).
 * When simulating fixes (simulatedValue !== value), draws the original arc softly
 * and highlights the simulated arc cleanly.
 */
export function renderGaugeSvg({ value, simulatedValue, band, simulatedBand, label, notMeasuredLabel = "not measured" }) {
  const size = 148;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 58;
  const strokeWidth = 10;
  const circumference = 2 * Math.PI * radius;

  const isSim = typeof simulatedValue === "number" && simulatedValue !== value;
  const activeValue = isSim ? simulatedValue : value;
  const activeBand = isSim ? simulatedBand : band;

  const clamp = (n) => Math.max(0, Math.min(100, Number(n) || 0));
  const origDash = (clamp(value) / 100) * circumference;
  const simDash = (clamp(activeValue) / 100) * circumference;

  // A score nothing measured shows an empty ring and a dash, never 0.
  const unmeasured = value === null || value === undefined;
  const aria = unmeasured
    ? `${label}: ${notMeasuredLabel}`
    : isSim
    ? `${label}: ${value} to ${simulatedValue} out of 100`
    : `${label}: ${value} out of 100`;

  const svg = svgEl(
    "svg",
    {
      class: `gauge-svg band-${activeBand}`,
      viewBox: `0 0 ${size} ${size}`,
      width: size,
      height: size,
      role: "img",
      "aria-label": aria
    },
    // Base ring track
    svgEl("circle", {
      class: "gauge-track",
      cx,
      cy,
      r: radius,
      fill: "none",
      "stroke-width": strokeWidth
    }),
    // If simulated, show the simulated target arc underneath, then original marker
    isSim
      ? svgEl("circle", {
          class: `gauge-arc-sim band-${activeBand}`,
          cx,
          cy,
          r: radius,
          fill: "none",
          "stroke-width": strokeWidth,
          "stroke-linecap": "round",
          "stroke-dasharray": `${simDash} ${circumference}`,
          transform: `rotate(-90 ${cx} ${cy})`
        })
      : null,
    // Primary current score arc
    svgEl("circle", {
      class: isSim ? "gauge-arc-base" : `gauge-arc band-${activeBand}`,
      cx,
      cy,
      r: radius,
      fill: "none",
      "stroke-width": strokeWidth,
      "stroke-linecap": "round",
      "stroke-dasharray": `${origDash} ${circumference}`,
      transform: `rotate(-90 ${cx} ${cy})`
    }),
    // Center score numeral
    svgEl(
      "text",
      {
        class: "gauge-value",
        x: cx,
        y: cy + 5,
        "text-anchor": "middle"
      },
      unmeasured ? "\u2013" : String(activeValue)
    ),
    unmeasured
      ? null
      : svgEl(
          "text",
          {
            class: "gauge-max",
            x: cx,
            y: cy + 25,
            "text-anchor": "middle"
          },
          "/ 100"
        )
  );

  return svg;
}

/**
 * Compact dual-line sparkline (SEO + GEO) for history entries with >= 2 runs.
 * Auto-scales vertically to the series range so score movement is clearly readable.
 */
export function renderSparklineSvg(points, label) {
  const width = 76;
  const height = 26;
  const padX = 4;
  const padY = 4;
  const usableW = width - padX * 2;
  const usableH = height - padY * 2;

  // Runs where a score was not measured leave a gap in that line, never a 0.
  const isNum = (v) => typeof v === "number" && Number.isFinite(v);
  const allVals = [];
  for (const pt of points) {
    if (isNum(pt.seo)) allVals.push(Math.max(0, Math.min(100, pt.seo)));
    if (isNum(pt.geo)) allVals.push(Math.max(0, Math.min(100, pt.geo)));
  }
  if (!allVals.length) allVals.push(0);
  let minVal = Math.min(...allVals);
  let maxVal = Math.max(...allVals);
  if (maxVal - minVal < 18) {
    const mid = (minVal + maxVal) / 2;
    minVal = Math.max(0, mid - 9);
    maxVal = Math.min(100, mid + 9);
  }
  const span = Math.max(1, maxVal - minVal);

  const toCoords = (key) =>
    points.flatMap((pt, idx) => {
      if (!isNum(pt[key])) return [];
      const x = points.length === 1 ? padX + usableW : padX + (idx / (points.length - 1)) * usableW;
      const val = Math.max(0, Math.min(100, pt[key]));
      const y = padY + usableH - ((val - minVal) / span) * usableH;
      return [[x, y]];
    });

  const seoCoords = toCoords("seo");
  const geoCoords = toCoords("geo");
  const toPath = (coords) => coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");

  const lastSeo = seoCoords[seoCoords.length - 1];
  const lastGeo = geoCoords[geoCoords.length - 1];

  return svgEl(
    "svg",
    {
      class: "sparkline",
      viewBox: `0 0 ${width} ${height}`,
      width,
      height,
      role: "img",
      "aria-label": label
    },
    svgEl("polyline", {
      class: "spark-seo",
      fill: "none",
      "stroke-width": 1.75,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      points: toPath(seoCoords)
    }),
    svgEl("polyline", {
      class: "spark-geo",
      fill: "none",
      "stroke-width": 1.75,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "stroke-dasharray": "3 2",
      points: toPath(geoCoords)
    }),
    lastSeo ? svgEl("circle", { class: "spark-seo-dot", cx: lastSeo[0], cy: lastSeo[1], r: 2.3 }) : null,
    lastGeo ? svgEl("circle", { class: "spark-geo-dot", cx: lastGeo[0], cy: lastGeo[1], r: 2.3 }) : null
  );
}

/** Minimal crisp inline SVG icons. Always aria-hidden since surrounding buttons carry labels. */
export function iconSvg(name, size = 18) {
  const attrs = {
    class: `icon icon-${name}`,
    viewBox: "0 0 24 24",
    width: size,
    height: size,
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.9",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true"
  };

  switch (name) {
    case "sun":
      return svgEl(
        "svg",
        attrs,
        svgEl("circle", { cx: 12, cy: 12, r: 4 }),
        svgEl("path", { d: "M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" })
      );
    case "moon":
      return svgEl("svg", attrs, svgEl("path", { d: "M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" }));
    case "copy":
      return svgEl(
        "svg",
        attrs,
        svgEl("rect", { x: 9, y: 9, width: 13, height: 13, rx: 2 }),
        svgEl("path", { d: "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" })
      );
    case "check":
      return svgEl("svg", attrs, svgEl("polyline", { points: "20 6 9 17 4 12" }));
    case "chevron":
      return svgEl("svg", attrs, svgEl("polyline", { points: "6 9 12 15 18 9" }));
    case "external":
      return svgEl(
        "svg",
        attrs,
        svgEl("path", { d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" }),
        svgEl("polyline", { points: "15 3 21 3 21 9" }),
        svgEl("line", { x1: 10, y1: 14, x2: 21, y2: 3 })
      );
    case "download":
      return svgEl(
        "svg",
        attrs,
        svgEl("path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" }),
        svgEl("polyline", { points: "7 10 12 15 17 10" }),
        svgEl("line", { x1: 12, y1: 15, x2: 12, y2: 3 })
      );
    case "print":
      return svgEl(
        "svg",
        attrs,
        svgEl("polyline", { points: "6 9 6 2 18 2 18 9" }),
        svgEl("path", { d: "M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" }),
        svgEl("rect", { x: 6, y: 14, width: 12, height: 8 })
      );
    case "trash":
      return svgEl(
        "svg",
        attrs,
        svgEl("polyline", { points: "3 6 5 6 21 6" }),
        svgEl("path", { d: "M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" }),
        svgEl("path", { d: "M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" })
      );
    case "upload":
      return svgEl(
        "svg",
        attrs,
        svgEl("path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" }),
        svgEl("polyline", { points: "17 8 12 3 7 8" }),
        svgEl("line", { x1: 12, y1: 3, x2: 12, y2: 15 })
      );
    case "reset":
      return svgEl(
        "svg",
        attrs,
        svgEl("polyline", { points: "1 4 1 10 7 10" }),
        svgEl("path", { d: "M3.51 15a9 9 0 1 0 2.13-9.36L1 10" })
      );
    case "alert":
      return svgEl(
        "svg",
        attrs,
        svgEl("circle", { cx: 12, cy: 12, r: 10 }),
        svgEl("line", { x1: 12, y1: 8, x2: 12, y2: 12 }),
        svgEl("line", { x1: 12, y1: 16, x2: 12.01, y2: 16 })
      );
    case "globe":
      return svgEl(
        "svg",
        attrs,
        svgEl("circle", { cx: 12, cy: 12, r: 9 }),
        svgEl("path", { d: "M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" })
      );
    case "folder":
      return svgEl(
        "svg",
        attrs,
        svgEl("path", { d: "M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" })
      );
    case "bolt":
      return svgEl("svg", attrs, svgEl("polygon", { points: "13 2 3 14 12 14 11 22 21 10 12 10 13 2" }));
    case "arrowLeft":
      return svgEl(
        "svg",
        attrs,
        svgEl("line", { x1: 19, y1: 12, x2: 5, y2: 12 }),
        svgEl("polyline", { points: "12 19 5 12 12 5" })
      );
    default:
      return svgEl("svg", attrs);
  }
}
