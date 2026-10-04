---
name: GeoCheck HTML reports
description: Offline audit reports for reading findings and comparing runs.
colors:
  paper: "#fafaf7"
  ink: "#18231e"
  muted: "#4e5c54"
  line: "#c8d0c9"
  accent: "#185c3e"
  high: "#8a2525"
  medium: "#735011"
  low: "#20577c"
  info: "#4e5c54"
  panel: "#edf1eb"
  white: "#fff"
typography:
  display:
    fontFamily: "Georgia, serif"
    fontSize: "clamp(2.3rem, 6vw, 4rem)"
    fontWeight: 700
    lineHeight: 1.1
  headline:
    fontFamily: "Georgia, serif"
    fontSize: "1.8rem"
    fontWeight: 700
    lineHeight: 1.2
  body:
    fontFamily: "system-ui, sans-serif"
    fontSize: "1rem"
    lineHeight: 1.65
rounded:
  field: "4px"
spacing:
  group: "1.5rem"
components:
  filter-field:
    backgroundColor: "{colors.white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.field}"
    padding: "0.5rem"
---

## Overview

This system applies to `src/report/html.ts`, not to terminal or Markdown output.
The report is a readable document: findings, measured evidence, and comparison
results lead. All fonts, styles, and filtering scripts work offline.

## Colors

CSS custom properties in `src/report/html.ts` are the implementation source.
Paper and ink form the main surface; green identifies links and focus. Severity
colors accompany explicit text labels, never replace them.

## Typography

Georgia headings contrast with the system sans-serif body. Body copy stays at
16px or above, with paragraphs capped at 72ch. Monospace is reserved for rule ids.

## Layout

The document has a 68rem maximum width. At 40rem and below, category scores use
one column and the crawler table omits its secondary rule-group column. Findings
remain full-width text rows. Filters wrap without horizontal scrolling; long URLs
and rule ids break within their available width.

## Elevation & Depth

No shadows or decorative effects. Rules separate rows; a tinted notice surface
marks incomplete measurement. All findings remain readable without JavaScript.

## Shapes

Native fields use a 4px radius and a minimum height of 44px. The rest of the
document uses flat sections and lists.

## Components

Filters have visible labels, keyboard focus, and a live result count. Severity,
category, and text search combine; an empty result has a visible message. Links
use an underline and open only HTTP(S) addresses. The print layout hides filter
controls while retaining the currently visible report content.

## Do's and Don'ts

- Do escape site-supplied text and keep report assets embedded.
- Do distinguish incomplete measurements from confirmed fixes.
- Do preserve the sampled pages and coverage notes alongside scores.
- Don't present scores, question headings, or answer lengths as proof of citation.
- Don't use color as the only severity indicator.
