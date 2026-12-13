// HTTP API client for `geocheck serve` plus offline `?mock=1` preview mode.

export function isMockMode() {
  try {
    return new URLSearchParams(window.location.search).get("mock") === "1";
  } catch {
    return false;
  }
}

export class ApiClientError extends Error {
  constructor(message, code = "internal", status = 500) {
    super(message);
    this.name = "ApiClientError";
    this.code = code;
    this.status = status;
  }
}

async function parseJsonSafe(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/** A JSON request to the local server. Returns { status, data }, throws ApiClientError on any error answer. */
export async function request(method, path, body) {
  const res = await fetch(path, {
    method,
    cache: "no-store",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new ApiClientError(
      (data && data.error) || `Request failed (${res.status})`,
      (data && data.code) || (res.status === 404 ? "not-found" : "internal"),
      res.status
    );
  }
  return { status: res.status, data };
}

/* ------------------------------------------------------------------ */
/* Mock mode store (used only when ?mock=1 is in the URL)             */
/* ------------------------------------------------------------------ */

let mockFixturePromise = null;
let mockHistory = null;
const mockReports = new Map();
const mockPendingRuns = new Map();

async function loadMockFixture() {
  if (!mockFixturePromise) {
    mockFixturePromise = (async () => {
      try {
        const realRes = await fetch("./fixtures/real-report.json", { cache: "no-store" });
        if (realRes.ok) return await realRes.json();
      } catch {
        // Fall back to sample fixture.
      }
      const sampleRes = await fetch("./fixtures/sample-report.json", { cache: "no-store" });
      if (!sampleRes.ok) {
        throw new ApiClientError("Could not load mock fixture.", "internal", sampleRes.status);
      }
      return await sampleRes.json();
    })();
  }
  return mockFixturePromise;
}

async function ensureMockStore() {
  const fixture = await loadMockFixture();
  if (!mockHistory) {
    const mainId = fixture.id || "20261204-101500-a1b2";
    const mainTarget = fixture.target || "https://example.com";
    const mainSeo = fixture.scores.seo.value;
    const mainGeo = fixture.scores.geo.value;
    const mainFindings = Array.isArray(fixture.findings) ? fixture.findings.length : 0;

    mockReports.set(mainId, fixture);

    // Build two earlier synthetic snapshots of the same target so trend sparklines
    // and the report header delta badge work out of the box in mock mode.
    const olderId1 = "20261112-093000-prev1";
    const olderId2 = "20261124-142000-prev2";
    const olderReport2 = {
      ...fixture,
      id: olderId2,
      createdAt: "2026-11-24T14:20:00.000Z",
      scores: {
        seo: { ...fixture.scores.seo, value: Math.max(40, mainSeo - 5) },
        geo: { ...fixture.scores.geo, value: Math.max(35, mainGeo - 9) }
      }
    };
    const olderReport1 = {
      ...fixture,
      id: olderId1,
      createdAt: "2026-11-12T09:30:00.000Z",
      scores: {
        seo: { ...fixture.scores.seo, value: Math.max(35, mainSeo - 11) },
        geo: { ...fixture.scores.geo, value: Math.max(30, mainGeo - 16) }
      }
    };
    mockReports.set(olderId2, olderReport2);
    mockReports.set(olderId1, olderReport1);

    const localId = "20261201-180500-loc1";
    const localReport = {
      ...fixture,
      id: localId,
      target: "C:\\sites\\bakery-preview",
      targetKind: "folder",
      createdAt: "2026-12-01T18:05:00.000Z"
    };
    mockReports.set(localId, localReport);

    mockHistory = [
      {
        id: mainId,
        target: mainTarget,
        targetKind: fixture.targetKind || "url",
        createdAt: fixture.createdAt || new Date().toISOString(),
        seo: mainSeo,
        geo: mainGeo,
        findings: mainFindings
      },
      {
        id: localId,
        target: "C:\\sites\\bakery-preview",
        targetKind: "folder",
        createdAt: "2026-12-01T18:05:00.000Z",
        seo: mainSeo,
        geo: mainGeo,
        findings: mainFindings
      },
      {
        id: olderId2,
        target: mainTarget,
        targetKind: fixture.targetKind || "url",
        createdAt: "2026-11-24T14:20:00.000Z",
        seo: Math.max(40, mainSeo - 5),
        geo: Math.max(35, mainGeo - 9),
        findings: mainFindings + 2
      },
      {
        id: olderId1,
        target: mainTarget,
        targetKind: fixture.targetKind || "url",
        createdAt: "2026-11-12T09:30:00.000Z",
        seo: Math.max(35, mainSeo - 11),
        geo: Math.max(30, mainGeo - 16),
        findings: mainFindings + 4
      }
    ];
  }
  return fixture;
}

function detectTargetKind(target) {
  const s = String(target || "").trim();
  if (/^[a-zA-Z]:[\\/]/.test(s) || s.startsWith("/") || s.startsWith("\\\\")) {
    return "folder";
  }
  return "url";
}

/* ------------------------------------------------------------------ */
/* Public API                                                         */
/* ------------------------------------------------------------------ */

export async function startAudit(payload) {
  const target = String(payload.target || "").trim();
  if (!target) {
    throw new ApiClientError("Target is required.", "bad-request", 400);
  }

  if (isMockMode()) {
    await ensureMockStore();
    const id = `mock-${Date.now().toString(36)}`;
    mockPendingRuns.set(id, {
      id,
      target,
      targetKind: detectTargetKind(target),
      options: payload
    });
    return { id };
  }

  const res = await fetch("/api/audits", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new ApiClientError(
      (data && data.error) || `Request failed (${res.status})`,
      (data && data.code) || "internal",
      res.status
    );
  }
  return data;
}

export async function getHistory() {
  if (isMockMode()) {
    await ensureMockStore();
    return [...mockHistory];
  }
  const res = await fetch("/api/history", { cache: "no-store" });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new ApiClientError(
      (data && data.error) || `Could not load history (${res.status})`,
      (data && data.code) || "internal",
      res.status
    );
  }
  return Array.isArray(data) ? data : [];
}

export async function deleteHistory(id) {
  if (isMockMode()) {
    await ensureMockStore();
    mockHistory = mockHistory.filter((item) => item.id !== id);
    mockReports.delete(id);
    return;
  }
  const res = await fetch(`/api/history/${encodeURIComponent(id)}`, {
    method: "DELETE"
  });
  if (!res.ok && res.status !== 204) {
    const data = await parseJsonSafe(res);
    throw new ApiClientError(
      (data && data.error) || `Could not delete run (${res.status})`,
      (data && data.code) || "internal",
      res.status
    );
  }
}

export async function getAudit(id) {
  if (isMockMode()) {
    await ensureMockStore();
    if (mockReports.has(id)) {
      return { status: "ready", report: mockReports.get(id) };
    }
    if (mockPendingRuns.has(id)) {
      return { status: "running" };
    }
    // In mock mode, allow opening "sample" or default fixture if someone visits #/report/sample.
    if (id === "sample" && mockHistory.length > 0) {
      return { status: "ready", report: mockReports.get(mockHistory[0].id) };
    }
    throw new ApiClientError("Audit not found.", "not-found", 404);
  }

  const res = await fetch(`/api/audits/${encodeURIComponent(id)}`, { cache: "no-store" });
  if (res.status === 202) {
    return { status: "running" };
  }
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new ApiClientError(
      (data && data.error) || `Could not load audit (${res.status})`,
      (data && data.code) || (res.status === 404 ? "not-found" : "internal"),
      res.status
    );
  }
  return { status: "ready", report: data };
}

export function subscribeAuditEvents(id, { onProgress, onDone, onError }) {
  if (isMockMode()) {
    let cancelled = false;
    const timers = [];

    (async () => {
      const fixture = await ensureMockStore();
      const pending = mockPendingRuns.get(id);
      if (!pending) {
        if (mockReports.has(id)) {
          onDone({ id });
          return;
        }
        onError({ code: "not-found", error: "Audit run not found." });
        return;
      }

      const target = pending.target;
      const shouldFailUnreachable = /unreachable|offline|fail-test/i.test(target);
      const steps = shouldFailUnreachable
        ? [
            { phase: "start", message: `Starting audit for ${target}`, t: 80 },
            { phase: "home", message: `Connecting to ${target}...`, t: 450 }
          ]
        : [
            { phase: "start", message: `Starting audit for ${target}`, t: 80 },
            { phase: "home", message: `Fetched home page (200 OK, 312 ms)`, t: 380 },
            { phase: "robots", message: `Reading robots.txt and evaluating 10 crawlers`, t: 720 },
            { phase: "sitemap", message: `Checking /sitemap.xml and /sitemap-index.xml`, t: 1050 },
            { phase: "pages", message: `Inspecting 5 discovered pages`, t: 1420 },
            { phase: "canonical", message: `Verifying canonical URLs and structured data`, t: 1760 },
            ...(pending.options && pending.options.pageSpeed
              ? [{ phase: "pagespeed", message: `Measuring mobile PageSpeed Insights`, t: 2050 }]
              : []),
            { phase: "scoring", message: `Computing SEO and GEO pillar scores`, t: 2220 }
          ];

      steps.forEach((step, index) => {
        const timer = setTimeout(() => {
          if (cancelled) return;
          onProgress(step);
          if (index === steps.length - 1) {
            const finishTimer = setTimeout(() => {
              if (cancelled) return;
              mockPendingRuns.delete(id);
              if (shouldFailUnreachable) {
                onError({
                  code: "unreachable",
                  error: `No HTTP response from ${target} (ENOTFOUND)`
                });
                return;
              }
              const cloned = {
                ...fixture,
                id,
                target,
                targetKind: pending.targetKind,
                createdAt: new Date().toISOString()
              };
              mockReports.set(id, cloned);
              mockHistory.unshift({
                id,
                target,
                targetKind: pending.targetKind,
                createdAt: cloned.createdAt,
                seo: cloned.scores.seo.value,
                geo: cloned.scores.geo.value,
                findings: cloned.findings.length
              });
              onDone({ id });
            }, 340);
            timers.push(finishTimer);
          }
        }, step.t);
        timers.push(timer);
      });
    })();

    return () => {
      cancelled = true;
      for (const timer of timers) clearTimeout(timer);
    };
  }

  return followEvents(`/api/audits/${encodeURIComponent(id)}/events`, id, () => getAudit(id), { onProgress, onDone, onError });
}

/**
 * Follows the server-sent events of a run. `check` reads the run itself when the
 * connection drops, to tell a finished run from a lost server.
 */
export function followEvents(url, id, check, { onProgress, onDone, onError }) {
  let closed = false;
  const source = new EventSource(url);

  source.addEventListener("progress", (ev) => {
    if (closed) return;
    try {
      onProgress(JSON.parse(ev.data));
    } catch {
      onProgress({ phase: "pages", message: String(ev.data || ""), t: 0 });
    }
  });

  source.addEventListener("done", (ev) => {
    if (closed) return;
    closed = true;
    source.close();
    try {
      onDone(JSON.parse(ev.data));
    } catch {
      onDone({ id });
    }
  });

  source.addEventListener("error", (ev) => {
    if (closed) return;
    // Server-sent `event: error` has a JSON payload in ev.data.
    if (typeof ev.data === "string" && ev.data.length > 0) {
      closed = true;
      source.close();
      try {
        onError(JSON.parse(ev.data));
      } catch {
        onError({ code: "internal", error: ev.data });
      }
      return;
    }

    // Native network disconnect: check whether the run actually finished or failed.
    closed = true;
    source.close();
    check()
      .then((result) => {
        if (result.status === "ready") {
          onDone({ id });
        } else {
          onError({ code: "internal", error: "Lost connection to the local audit server." });
        }
      })
      .catch((err) => {
        onError({
          code: err.code || "internal",
          error: err.message || "Lost connection to the local audit server."
        });
      });
  });

  return () => {
    closed = true;
    source.close();
  };
}
