// Pure scoring, What-If simulation, history delta, and localStorage helpers.
// Follows the exact formula specified in src/dashboard/contract.ts:
//   pillar.score = max(0, round(100 - sum of penalty of open findings in that pillar))
//   score.value  = round(sum over measured pillars of pillar.score * pillar.weight
//                  / sum of their weights); a pillar with measured === false is left out,
//                  and with no measured pillar the value is null ("unmeasured", never 0)

const FIX_STORAGE_PREFIX = "geocheck.sim.";

export function bandFor(value) {
  if (value === null || value === undefined) return "unmeasured";
  if (value >= 90) return "excellent";
  if (value >= 75) return "good";
  if (value >= 50) return "fair";
  return "poor";
}

/** A score for a compact label: a dash when it was not measured, never 0. */
export function scoreLabel(value) {
  return typeof value === "number" ? String(value) : "\u2013";
}

export function simulateScoreKind(report, kind, fixedSet) {
  const baseScore = report.scores[kind];
  const findings = Array.isArray(report.findings) ? report.findings : [];

  const pillars = baseScore.pillars.map((pillar) => {
    let openPenalty = 0;
    let openCount = 0;
    let fixedCount = 0;

    for (const f of findings) {
      const imp = f.impact && f.impact[kind];
      if (!imp || imp.pillar !== pillar.id) continue;
      if (fixedSet.has(f.key)) {
        fixedCount += 1;
      } else {
        openCount += 1;
        openPenalty += Number(imp.penalty) || 0;
      }
    }

    const simulatedScore = Math.max(0, Math.round(100 - openPenalty));
    return {
      ...pillar,
      simulatedScore,
      openCount,
      fixedCount,
      delta: simulatedScore - pillar.score
    };
  });

  const counted = pillars.filter((p) => p.measured !== false);
  const totalWeight = counted.reduce((sum, p) => sum + p.weight, 0);
  const weighted = counted.reduce((sum, p) => sum + p.simulatedScore * p.weight, 0);
  const simulatedValue = totalWeight ? Math.round(weighted / totalWeight) : null;
  const simulatedBand = bandFor(simulatedValue);

  return {
    kind,
    originalValue: baseScore.value,
    originalBand: baseScore.band,
    simulatedValue,
    simulatedBand,
    delta: simulatedValue === null || baseScore.value === null ? 0 : simulatedValue - baseScore.value,
    summary: baseScore.summary,
    pillars
  };
}

export function simulateReport(report, fixedSet) {
  const findings = Array.isArray(report.findings) ? report.findings : [];
  const validKeys = new Set(findings.map((f) => f.key));
  const cleanFixed = new Set();
  for (const key of fixedSet) {
    if (validKeys.has(key)) cleanFixed.add(key);
  }

  return {
    seo: simulateScoreKind(report, "seo", cleanFixed),
    geo: simulateScoreKind(report, "geo", cleanFixed),
    activeCount: cleanFixed.size,
    totalCount: findings.length
  };
}

export function normalizeTarget(target) {
  return String(target || "")
    .trim()
    .toLowerCase()
    .replace(/\/+$/, "");
}

export function computeHistoryDelta(report, history) {
  if (!report || !Array.isArray(history) || history.length === 0) return null;
  const targetNorm = normalizeTarget(report.target);
  const currentTime = Date.parse(report.createdAt || "") || Infinity;

  // History arrives newest first; pick the most recent previous run of the same target.
  const candidates = history.filter(
    (entry) => entry.id !== report.id && normalizeTarget(entry.target) === targetNorm
  );
  if (candidates.length === 0) return null;

  const older = candidates.filter((entry) => {
    const ts = Date.parse(entry.createdAt || "");
    return Number.isNaN(ts) || ts <= currentTime;
  });

  const prev = (older.length > 0 ? older : candidates)[0];
  return {
    prevId: prev.id,
    prevDate: prev.createdAt,
    seoDelta: diffOrNull(report.scores.seo.value, prev.seo),
    geoDelta: diffOrNull(report.scores.geo.value, prev.geo)
  };
}

/** A score change, null when either side was not measured. */
function diffOrNull(now, before) {
  return typeof now === "number" && typeof before === "number" ? now - before : null;
}

export function groupHistoryTrends(history) {
  const byTarget = new Map();
  if (!Array.isArray(history)) return byTarget;

  // Iterate oldest -> newest so sparklines flow left to right.
  const ordered = [...history].sort((a, b) => {
    const ta = Date.parse(a.createdAt || "") || 0;
    const tb = Date.parse(b.createdAt || "") || 0;
    return ta - tb;
  });

  for (const entry of ordered) {
    const key = normalizeTarget(entry.target);
    if (!byTarget.has(key)) byTarget.set(key, []);
    byTarget.get(key).push({
      id: entry.id,
      createdAt: entry.createdAt,
      seo: entry.seo,
      geo: entry.geo
    });
  }
  return byTarget;
}

export function maxFindingGain(finding) {
  const seoGain = finding.impact && finding.impact.seo ? Number(finding.impact.seo.gain) || 0 : 0;
  const geoGain = finding.impact && finding.impact.geo ? Number(finding.impact.geo.gain) || 0 : 0;
  return Math.max(seoGain, geoGain);
}

export function totalFindingGain(finding) {
  const seoGain = finding.impact && finding.impact.seo ? Number(finding.impact.seo.gain) || 0 : 0;
  const geoGain = finding.impact && finding.impact.geo ? Number(finding.impact.geo.gain) || 0 : 0;
  return seoGain + geoGain;
}

export function loadFixedKeys(reportId) {
  const set = new Set();
  if (!reportId) return set;
  try {
    const raw = localStorage.getItem(FIX_STORAGE_PREFIX + reportId);
    if (!raw) return set;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === "string") set.add(item);
      }
    }
  } catch {
    // Ignore storage errors or corrupted data.
  }
  return set;
}

export function saveFixedKeys(reportId, fixedSet) {
  if (!reportId) return;
  try {
    const arr = Array.from(fixedSet);
    if (arr.length === 0) {
      localStorage.removeItem(FIX_STORAGE_PREFIX + reportId);
    } else {
      localStorage.setItem(FIX_STORAGE_PREFIX + reportId, JSON.stringify(arr));
    }
  } catch {
    // Ignore quota or privacy mode errors.
  }
}
