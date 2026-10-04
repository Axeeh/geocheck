import type { AuditComparison, Issue } from "../types.js";

export function formatComparison(diff: AuditComparison, markdown = false): string {
  const delta = diff.scoreDelta.overall;
  const lines = [markdown ? "## Changes since baseline" : "Changes since baseline", "",
    `${diff.before.date} → ${diff.after.date}: score ${delta >= 0 ? "+" : ""}${delta}`,
    `${diff.added.length} new, ${diff.resolved.length} resolved, ${diff.changed.length} changed, ${diff.unchanged.length} unchanged, ${diff.unverified.length} unverified`, ""];
  const list = (label: string, issues: Issue[]) => {
    for (const i of issues) lines.push(`- ${label} [${i.severity}] ${i.id}${i.where ? ` (${i.where})` : ""}: ${i.message}`);
  };
  list("NEW", diff.added);
  list("RESOLVED", diff.resolved);
  for (const change of diff.changed) lines.push(`- CHANGED ${change.after.id}${change.after.where ? ` (${change.after.where})` : ""}: [${change.before.severity}] ${change.before.message} → [${change.after.severity}] ${change.after.message}`);
  list("UNVERIFIED", diff.unverified);
  for (const warning of diff.warnings) lines.push(`- Note: ${warning}`);
  return lines.join("\n");
}
