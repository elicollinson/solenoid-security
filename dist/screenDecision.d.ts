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
export declare function settles(pass: PassVerdict): boolean;
/** The passes that ran, OR-ed. Inconclusive only when nothing flagged. */
export declare function combinePasses(passes: PassVerdict[]): PassVerdict;
/** The decision for a combined outcome. */
export declare function decideScreen(outcome: PassVerdict, context: DecisionContext): Decision;
