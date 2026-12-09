import type { Category } from "../types.js";

export const CATEGORY_LABEL: Record<Category, string> = {
  crawl: "Crawl & index",
  onpage: "On-page",
  ai: "AI readiness",
  local: "Local",
};

/** A dashboard score for text reports: "not measured" when nothing measured it, never 0. */
export const outOf100 = (value: number | null): string => (value === null ? "not measured" : `${value}/100`);
