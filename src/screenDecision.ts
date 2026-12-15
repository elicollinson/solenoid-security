/**
 * Screening decisions
 *
 * How a screen's passes combine, and what the combined outcome means for the
 * text. Kept apart from `screen.ts` so it can be proved: see VERIFICATION.md.
 *
 * A pass reports three things: whether its aggregated verdict flagged a prompt
 * injection, whether it is inconclusive (the outcome depends on answers a
 * provider did not give), and whether any assessment matched another content
 * filter. Passes are OR-ed. A content-filter match blocks whatever else is
 * true, and an outcome that depends on missing answers is never `allow`.
 */

/** One pass of a screen, as it bears on the decision. */
export interface PassVerdict {
  flagged: boolean;
  inconclusive: boolean;
  contentBlocked: boolean;
}

/** What a screen does when its outcome depends on a provider that gave no verdict. */
export type InconclusivePolicy = "error" | "quarantine" | "block";

/** `error` means: throw `ScreeningError` with code `"inconclusive"`. */
export type Decision = "allow" | "observe" | "quarantine" | "block" | "error";

/** What the decision needs to know besides the passes. */
export interface DecisionContext {
  /** The text's origin only records a flag (`actionFor(origin) === "observe"`). */
  observeOrigin: boolean;
  /** The boundary is `tool_output`. */
  toolOutput: boolean;
  /** `onToolOutputInjection` is `"block"`. */
  toolOutputBlocks: boolean;
  onInconclusive: InconclusivePolicy;
}

/** After this pass, a cascade runs no further pass. */
export function settles(pass: PassVerdict): boolean {
  //@ verify
  //@ ensures \result === (pass.flagged || pass.contentBlocked)
  return pass.flagged || pass.contentBlocked;
}

/** The passes that ran, OR-ed. Inconclusive only when nothing flagged. */
export function combinePasses(passes: PassVerdict[]): PassVerdict {
  //@ verify
  //@ ensures \result.flagged === exists(k, 0 <= k && k < passes.length && passes[k].flagged)
  //@ ensures \result.contentBlocked === exists(k, 0 <= k && k < passes.length && passes[k].contentBlocked)
  //@ ensures \result.inconclusive === (!exists(k, 0 <= k && k < passes.length && passes[k].flagged) && exists(k, 0 <= k && k < passes.length && passes[k].inconclusive))
  let flagged = false;
  let inconclusive = false;
  let contentBlocked = false;
  for (let i = 0; i < passes.length; i++) {
    //@ invariant 0 <= i && i <= passes.length
    //@ decreases passes.length - i
    //@ invariant flagged === exists(k, 0 <= k && k < i && passes[k].flagged)
    //@ invariant inconclusive === exists(k, 0 <= k && k < i && passes[k].inconclusive)
    //@ invariant contentBlocked === exists(k, 0 <= k && k < i && passes[k].contentBlocked)
    const pass = passes[i]!;
    if (pass.flagged) flagged = true;
    if (pass.inconclusive) inconclusive = true;
    if (pass.contentBlocked) contentBlocked = true;
  }
  return { flagged, inconclusive: !flagged && inconclusive, contentBlocked };
}

/** The decision for a combined outcome. */
export function decideScreen(outcome: PassVerdict, context: DecisionContext): Decision {
  //@ verify
  //@ ensures (\result === "allow") === (!outcome.flagged && !outcome.contentBlocked && !outcome.inconclusive)
  //@ ensures outcome.contentBlocked ==> \result === "block"
  //@ ensures (!outcome.flagged && !outcome.contentBlocked && outcome.inconclusive && context.onInconclusive === "error") ==> \result === "error"
  //@ ensures (!outcome.flagged && !outcome.contentBlocked && outcome.inconclusive && context.onInconclusive === "quarantine") ==> \result === "quarantine"
  //@ ensures (!outcome.flagged && !outcome.contentBlocked && outcome.inconclusive && context.onInconclusive === "block") ==> \result === "block"
  //@ ensures \result === "error" ==> (!outcome.flagged && !outcome.contentBlocked && outcome.inconclusive && context.onInconclusive === "error")
  //@ ensures \result === "observe" ==> (outcome.flagged && !outcome.contentBlocked && context.observeOrigin)
  //@ ensures (outcome.flagged && !outcome.contentBlocked) ==> \result === (context.observeOrigin ? "observe" : context.toolOutput && !context.toolOutputBlocks ? "quarantine" : "block")
  if (!outcome.flagged && !outcome.contentBlocked && !outcome.inconclusive) return "allow";
  if (outcome.contentBlocked) return "block";
  if (!outcome.flagged) {
    return context.onInconclusive === "error" ? "error" : context.onInconclusive === "quarantine" ? "quarantine" : "block";
  }
  if (context.observeOrigin) return "observe";
  if (context.toolOutput && !context.toolOutputBlocks) return "quarantine";
  return "block";
}
