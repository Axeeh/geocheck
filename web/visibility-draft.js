// The measurement form as the person left it. The questions take time to write: they outlive the tab, also after a run that got no answer.

import { isMockMode } from "./api.js";
import { EMPTY_FORM } from "./visibility-config.js";

export const MAX_RUNS = 10;
const KEY = "geocheck.visibility.draft";

/** `base` is the config the form was filled from (see `formToConfig`), `engines` is null until the list is known. */
export const emptyDraft = () => ({ form: { ...EMPTY_FORM }, base: null, engines: null, runs: 1 });

export function readDraft() {
  if (isMockMode()) return null;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (!saved?.form) return null;
    const form = Object.fromEntries(Object.keys(EMPTY_FORM).map((key) => [key, typeof saved.form[key] === "string" ? saved.form[key] : ""]));
    const runs = Number.isInteger(saved.runs) ? Math.min(MAX_RUNS, Math.max(1, saved.runs)) : 1;
    return { form, base: saved.base ?? null, engines: Array.isArray(saved.engines) ? saved.engines : null, runs };
  } catch {
    return null;
  }
}

export function saveDraft({ form, base, engines, runs }) {
  if (isMockMode()) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ form, base, engines, runs }));
  } catch {
    // Storage can be full or blocked: the draft then lasts as long as the page.
  }
}

/** Host of a site however it was typed, so "https://www.example.com/" and "example.com" are the same one. */
function hostOf(site) {
  const text = site.trim();
  try {
    return new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`).hostname.replace(/^www\./, "");
  } catch {
    return text.toLowerCase();
  }
}

/** The draft to show for an audited site: the questions about another business are left behind. */
export function draftFor(draft, domain) {
  if (draft.form.domain.trim() && hostOf(draft.form.domain) === hostOf(domain)) return draft;
  const next = draft.form.domain.trim() ? emptyDraft() : draft;
  next.form.domain = domain;
  return next;
}
