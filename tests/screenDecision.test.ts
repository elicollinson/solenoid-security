import { describe, expect, test } from "bun:test";
import { createSecurity, type ScreeningAssessment, type SegmentAssessment, type TextScreeningProvider } from "../src/index.js";
import { combinePasses, decideScreen, settles, type DecisionContext, type InconclusivePolicy, type PassVerdict } from "../src/screenDecision.js";
import { aggregate, type ScreeningAggregator } from "../src/techniques.js";

// The decision `screen` made before it moved into src/screenDecision.ts,
// copied unchanged apart from returning "error" where it threw.
function before(flagged: boolean, hasContentBlock: boolean, inconclusive: boolean, observe: boolean, toolOutput: boolean, toolOutputBlocks: boolean, onInconclusive: InconclusivePolicy) {
  const blocked = flagged || hasContentBlock;
  if (!flagged && !blocked && !inconclusive) return "allow";
  if (hasContentBlock || (!flagged && blocked)) return "block";
  if (!flagged) return onInconclusive === "error" ? "error" : onInconclusive;
  if (observe) return "observe";
  if (toolOutput && !toolOutputBlocks) return "quarantine";
  return "block";
}

const bools = [false, true];
const policies: InconclusivePolicy[] = ["error", "quarantine", "block"];

describe("decideScreen", () => {
  test("decides exactly as screen did, for every outcome and setting", () => {
    let cases = 0;
    for (const flagged of bools) for (const contentBlocked of bools) for (const rawInconclusive of bools)
      for (const observeOrigin of bools) for (const toolOutput of bools) for (const toolOutputBlocks of bools) for (const onInconclusive of policies) {
        // combinePasses never reports a flagged outcome as inconclusive.
        const inconclusive = !flagged && rawInconclusive;
        const context: DecisionContext = { observeOrigin, toolOutput, toolOutputBlocks, onInconclusive };
        expect(decideScreen({ flagged, inconclusive, contentBlocked }, context))
          .toBe(before(flagged, contentBlocked, inconclusive, observeOrigin, toolOutput, toolOutputBlocks, onInconclusive));
        cases++;
      }
    expect(cases).toBe(2 ** 6 * 3);
  });

  test("combinePasses and settles match the code they replaced", () => {
    let seed = 7;
    const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    for (let run = 0; run < 500; run++) {
      const passes: PassVerdict[] = Array.from({ length: Math.floor(next() * 4) }, () => ({ flagged: next() < 0.3, inconclusive: next() < 0.3, contentBlocked: next() < 0.15 }));
      const flagged = passes.some((p) => p.flagged);
      expect(combinePasses(passes)).toEqual({
        flagged,
        inconclusive: !flagged && passes.some((p) => p.inconclusive),
        contentBlocked: passes.some((p) => p.contentBlocked),
      });
      for (const pass of passes) expect(settles(pass)).toBe(pass.flagged || pass.contentBlocked);
    }
  });
});

describe("the two-reading rule in aggregate", () => {
  let seed = 11;
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const scores = [0, 0.2, 0.5, 0.7, 1];
  const answer = (flagged: boolean, score: number): ScreeningAssessment =>
    ({ flagged, blocked: flagged, label: flagged ? "MALICIOUS" : "BENIGN", score });
  const missing: ScreeningAssessment = { flagged: false, blocked: false, label: "INCONCLUSIVE", score: Number.NaN, inconclusive: true };
  const aggregators: ScreeningAggregator[] = [
    "any", "all",
    ...(["max", "mean", "min"] as const).flatMap((reduce) => [0, 0.5, 0.7, 1].flatMap((threshold) =>
      ([">", ">="] as const).map((comparator) => ({ kind: "score" as const, reduce, threshold, comparator })))),
  ];

  // Every way the missing answers could have come back, from a grid of flags and scores.
  function* fillings(results: SegmentAssessment[], at = 0): Generator<SegmentAssessment[]> {
    if (at === results.length) { yield results; return; }
    if (!results[at]!.assessment.inconclusive) { yield* fillings(results, at + 1); return; }
    for (const flagged of bools) for (const score of scores) {
      const copy = results.slice();
      copy[at] = { ...copy[at]!, assessment: answer(flagged, score) };
      yield* fillings(copy, at + 1);
    }
  }

  test("a conclusive verdict is what every possible answer would give; an inconclusive one could go either way", () => {
    let checked = 0;
    for (let run = 0; run < 300; run++) {
      const results: SegmentAssessment[] = Array.from({ length: 1 + Math.floor(next() * 4) }, (_, segment) => ({
        model: "m", segment,
        assessment: next() < 0.35 ? missing : answer(next() < 0.4, scores[Math.floor(next() * scores.length)]!),
      }));
      for (const aggregator of aggregators) {
        const verdict = aggregate(results, aggregator);
        const outcomes = new Set<boolean>();
        for (const filled of fillings(results)) outcomes.add(aggregate(filled, aggregator).flagged);
        if (verdict.inconclusive) expect([...outcomes].sort()).toEqual([false, true]);
        else expect([...outcomes]).toEqual([verdict.flagged]);
        checked++;
      }
    }
    expect(checked).toBe(300 * aggregators.length);
  });
});

describe("the cascade's early stop", () => {
  const cascade = {
    kind: "cascade",
    first: { kind: "full_text" },
    then: { kind: "sliding_word_window", windowWords: 2, strideWords: 2 },
  } as const;
  const flag: ScreeningAssessment = { flagged: true, blocked: true, label: "MALICIOUS", score: 0.9, matchedFilters: ["pi_and_jailbreak"] };
  const harmful: ScreeningAssessment = { flagged: false, blocked: true, label: "CONTENT_BLOCKED", score: 0, matchedFilters: ["dangerous"] };

  // Documents a limit proved in CascadeStopOnFlagCanSkipAContentBlock: after a
  // flagged first pass the windows never run, so a content filter only a window
  // would match is never consulted. Where a flag only observes, that is the
  // difference between observe and block.
  test("after a flag, a content-filter match only a window would find is not looked for", async () => {
    const seen: number[] = [];
    const provider: TextScreeningProvider = { assess: async (parts) => { seen.push(parts.length); return seen.length === 1 ? flag : harmful; } };
    const security = createSecurity({ provider, screening: { technique: cascade } });
    const result = await security.screen({ type: "text", content: "one two three four", origin: "operator" });
    expect(seen).toHaveLength(1);
    expect(result.decision).toBe("observe");
  });
});
