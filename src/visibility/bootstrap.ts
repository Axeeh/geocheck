import type { AnswerRecord, QuestionBootstrap, RateInterval } from "./types.js";

const RESAMPLES = 10_000;

function percentileInterval(samples: Float64Array): RateInterval {
  samples.sort();
  const quantile = (p: number) => {
    const index = (samples.length - 1) * p;
    const lower = Math.floor(index);
    const value = samples[lower] + (index - lower) * (samples[Math.ceil(index)] - samples[lower]);
    return Math.round(value * 1000) / 1000;
  };
  return { low: quantile(0.025), high: quantile(0.975) };
}

/** Resample whole questions, retaining the observed answer weights within each draw. */
export function questionBootstrap(records: AnswerRecord[]): QuestionBootstrap {
  const counts = new Map<string, { answers: number; mentioned: number; cited: number; sourced: number }>();
  for (const { prompt, ok, analysis } of records) {
    if (!ok || !analysis) continue;
    let group = counts.get(prompt);
    if (!group) {
      group = { answers: 0, mentioned: 0, cited: 0, sourced: 0 };
      counts.set(prompt, group);
    }
    group.answers++;
    group.mentioned += Number(analysis.mentioned);
    group.cited += Number(analysis.cited);
    group.sourced += Number(analysis.sourced);
  }
  const questions = counts.size;
  if (questions < 2) return { questions, intervals: null };

  // Canonical question order also makes resumed and concurrent runs reproducible.
  const groups = [...counts.keys()].sort().map((prompt) => counts.get(prompt)!);
  const mentions = new Float64Array(RESAMPLES);
  const citations = new Float64Array(RESAMPLES);
  const sources = new Float64Array(RESAMPLES);
  let seed = 42;
  for (let sample = 0; sample < RESAMPLES; sample++) {
    let answers = 0, mentioned = 0, cited = 0, sourced = 0;
    for (let draw = 0; draw < questions; draw++) {
      // Park-Miller PRNG. The integer product stays within JS's exact range.
      seed = (seed * 48271) % 2147483647;
      const group = groups[Math.floor((seed / 2147483647) * questions)];
      answers += group.answers;
      mentioned += group.mentioned;
      cited += group.cited;
      sourced += group.sourced;
    }
    mentions[sample] = mentioned / answers;
    citations[sample] = cited / answers;
    sources[sample] = sourced / answers;
  }
  return {
    questions,
    intervals: {
      mentionRate: percentileInterval(mentions),
      citationRate: percentileInterval(citations),
      sourceRate: percentileInterval(sources),
    },
  };
}
