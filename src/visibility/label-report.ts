import { oneLine } from "./labels.js";
import { CHANNEL_LABEL, rate, SHORT } from "./report.js";
import type { LabelChannelScore, LabelDisagreement, LabelEvaluation, MatchScore } from "./types.js";

interface Row { name: string; score: MatchScore }

/** The brand, each engine when there is more than one, then the competitors. */
function rows(e: LabelEvaluation, c: LabelChannelScore): Row[] {
  const engines = Object.entries(c.byEngine) as [keyof typeof SHORT, MatchScore][];
  return [
    ...(c.brand.labeled ? [{ name: e.brand, score: c.brand }] : []),
    ...(engines.length > 1 ? engines.map(([id, score]) => ({ name: `${e.brand}, ${SHORT[id]}`, score })) : []),
    ...c.competitors.map((score) => ({ name: score.name, score })),
  ];
}

const cells = (s: MatchScore) => [String(s.labeled), rate(s.precision), rate(s.recall), rate(s.toolRate), rate(s.labelRate)];
const HEADERS = ["Labelled", "Precision", "Recall", "Named (matching)", "Named (labels)"];

function intro(e: LabelEvaluation): string {
  const { labeled, unsure, answers } = e.counts;
  return `${labeled} of ${answers} answers labelled${unsure ? `, ${unsure} more marked unsure and left out of the rates of ${e.brand}` : ""}. ` +
    (e.matching === "config" ? "The saved answers were matched again with the config." : `Verdicts as saved in the report (geocheck ${e.reportVersion}).`);
}

const ERROR_LABEL: Record<LabelDisagreement["error"], string> = { "false-match": "False match", missed: "Missed" };

function notes(e: LabelEvaluation): string[] {
  const out = [
    "Precision: of the answers the matching counted, how many really name it. Recall: of the answers that really name it, how many it counted. Ranges in brackets are 95% Wilson intervals.",
  ];
  for (const { channel, brand } of e.channels) {
    if (brand.labeled < 30) out.push(`Only ${brand.labeled} labelled answers for ${CHANNEL_LABEL[channel]}: the ranges are wide.`);
    const named = brand.truePositives + brand.falseNegatives;
    if (brand.labeled && named < 10) out.push(`Only ${named} of them name ${e.brand}, so its recall is uncertain.`);
  }
  if (e.configBrand !== undefined && e.configBrand !== e.brand) {
    out.push(`The config calls the brand ${e.configBrand}. The labels say which answers name ${e.brand}: the rates mean something only if both are the same business.`);
  }
  if (e.counts.labeled < e.counts.answers) out.push("The rates describe the labelled answers only.");
  if (e.counts.unmatched) out.push(`${e.counts.unmatched} labels belong to answers that are not in this report and were ignored.`);
  if (e.ignoredNames.length) out.push(`Not compared, because ${e.matching === "config" ? "the config" : "the report"} has no competitor with this exact name: ${e.ignoredNames.join(", ")}.`);
  return out;
}

export function formatEvaluationText(e: LabelEvaluation): string {
  const L = [oneLine(`geocheck eval  ${e.brand} (${e.domain}), report of ${e.reportDate.slice(0, 10)}`), oneLine(intro(e))];
  for (const c of e.channels) {
    const list = rows(e, c).map((r) => ({ ...r, name: oneLine(r.name) }));
    const width = Math.max(12, ...list.map((r) => r.name.length));
    const line = (name: string, values: string[]) => [name.padEnd(width), values[0].padEnd(8), ...values.slice(1).map((v) => v.padEnd(17))].join("  ").trimEnd();
    L.push("", CHANNEL_LABEL[c.channel], line("", HEADERS), ...list.map((r) => line(r.name, cells(r.score))));
  }
  L.push("", e.disagreements.length ? `Where the matching and the labels differ (${e.disagreements.length})` : "The matching agrees with every label.");
  for (const d of e.disagreements) {
    L.push(`  ${ERROR_LABEL[d.error]}: ${oneLine(d.name)}  ${SHORT[d.engine]}, ${oneLine(`run ${d.run}: ${d.prompt}`)}`, `    ${oneLine(d.excerpt)}`);
  }
  L.push("", "Notes", ...notes(e).map((n) => `  - ${oneLine(n)}`));
  return L.join("\n");
}

/** Reports can be edited and answers are other people's text: no table break, no HTML, no link or image to load. */
const md = (text: string) => oneLine(text).replace(/[\\`*_[\]<>|!#]/g, "\\$&");

export function formatEvaluationMarkdown(e: LabelEvaluation): string {
  const L = [`# Matching check: ${md(e.brand)}`, "", `Domain ${md(e.domain)}, report of ${md(e.reportDate.slice(0, 10))}. ${md(intro(e))}`];
  for (const c of e.channels) {
    L.push("", `## ${CHANNEL_LABEL[c.channel]}`, "", `| | ${HEADERS.join(" | ")} |`, "|---|---:|---|---|---|---|",
      ...rows(e, c).map((r) => `| ${md(r.name)} | ${cells(r.score).join(" | ")} |`));
  }
  L.push("", "## Differences", "");
  if (!e.disagreements.length) L.push("The matching agrees with every label.");
  for (const d of e.disagreements) L.push(`- **${ERROR_LABEL[d.error]}: ${md(d.name)}**, ${SHORT[d.engine]}, ${md(`run ${d.run}: ${d.prompt}`)}`, `  > ${md(d.excerpt)}`);
  L.push("", "## Notes", "", ...notes(e).map((n) => `- ${md(n)}`));
  return L.join("\n");
}
