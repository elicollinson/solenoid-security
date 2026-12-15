# Verification

Parts of this package are formally verified with [LemmaScript](https://github.com/midspiral/LemmaScript) and [Dafny](https://dafny.org). LemmaScript translates annotated TypeScript into Dafny, and Dafny proves the annotations. The TypeScript that ships is the code that is proved: only `//@` comments were added, plus the small behaviour-preserving changes listed under "Code changes".

```bash
scripts/verify-proofs.sh        # Dafny: needs node, git, Dafny 4.11.0 and Z3 4.12.1 on PATH
scripts/verify-lean.sh          # Lean: needs node, git and elan
```

CI runs both (`.github/workflows/proofs.yml`, with `--ci`) and fails if a committed generated file is out of date. The Lean job is allowed to fail: it depends on Mathlib's prebuilt cache.

## Coverage

Every source file, and the strongest thing that holds for it. **Proved**: the shipped code itself is proved against a written contract. **Modelled**: a hand-written model of the code is proved, and tests tie the model to the code. **Tested**: tests only. Lines are as of this writing.

| File | Lines | Coverage | What, and why no more |
|---|---|---|---|
| `permissions.ts` | 200 | Proved (Dafny) | Both resolvers, `matchRule`, `capabilityFor` properties. Not ported to Lean: the Dafny proof is mostly hand-written lemmas, and a port means restating the spec. |
| `unattended.ts` | 124 | Proved (Dafny); `decideUnattendedWrite` also in Lean | The Lean proof holds for any `capabilityFor`. `capabilityCeiling` is not in Lean: its loop needs invariants over a hash map that the TypeScript does not state. The two wrappers are `async` glue: tested. |
| `screenDecision.ts` | 87 | Proved (Dafny and Lean) | All three functions in both. |
| `screen.ts` | 291 | Decision proved through `screenDecision.ts`; rest tested | Segmenting, provider calls and the result record are `async` and record-building. |
| `techniques.ts` | 245 | `aggregate`'s two-reading rule modelled; rest tested | Segmentation uses regexes, `Math.random` and `Buffer`, outside what LemmaScript translates. |
| `approvals.ts` | 886 | One approval's lifecycle modelled; tested | A class of `async` methods over a store, with a lock. |
| `trust.ts` | 71 | Tested | One table lookup; LemmaScript cannot model a `Record` keyed by a string-literal union. |
| `toolGate.ts` | 41 | Tested | `AsyncLocalStorage` plumbing. |
| `authoredText.ts` | 142 | Tested | String redaction by search and replace. A proof would need a string model of `replaceAll` and overlapping entries. Candidate for later. |
| `llmJudge.ts`, `modelArmor.ts` | 583 | Tested; quality measured by `evals/` | Network clients for model providers. What they return is what the evals measure, and is outside any proof. |
| `index.ts` | 20 | Not applicable | Re-exports. |

Proved code: `permissions.ts`, `unattended.ts` and `screenDecision.ts`, about 410 of 2,690 lines, plus the decision inside `screen.ts`. The models cover the approval lifecycle in `approvals.ts` and `aggregate` in `techniques.ts`. The rest is I/O, `async` coordination, string handling, or provider clients.

## What is proved

### `src/permissions.ts`: standing permission rules

Proofs: `verification/dafny/src/permissions.dfy`, 44 obligations.

The two resolvers are proved equal to a spec that states the documented rules directly (`ResolveSpec`, `ScopedSpec`). On top of that spec:

| Theorem | Says |
|---|---|
| `DenyIsFinal` | A deny in the person's or the agent's rules makes the answer deny. |
| `AllowNeedsAnAllow` | An allow comes only from an allow: the person's, or the agent's when the person has no rule. Never past a deny. |
| `PersonDecides` | Past a deny, the person's rule decides over the agent's. |
| `NoRuleAsks` | With no rule in either set, the answer is ask. |
| `AddingDenyNeverLoosens` | Adding a deny rule to either set leaves the answer as it was or makes it deny. |
| `ScopedDenyIsFinal` | `readOnly`, or a deny in any of the four layers, denies. |
| `ScopedAllowNeedsAnAllow` | An allow needs no deny anywhere, and the first layer with a rule (person, workflow, global, agent) to say allow. |
| `ScopedExplanationIsTrue` | The `scope` and `matchedKey` reported name a layer that really holds that rule. `default` is reported only when no layer has a rule. |
| `ScopedAddingDenyNeverLoosens` | Adding a deny to any one layer never loosens the answer. |
| `ResolversAgree` | `resolveScopedPermission` with only person and agent rules answers what `resolvePermission` does. |
| `NamespacedToolCapability` | Every tool `<ns>_<rest>` gets `<ns>.write` when `ns` has no `_`. |
| `HyphenatedToolCapability` | `<ns>-<rest>` gets `<ns>.write` when `ns` has no `_` or `-` and `rest` has no `_`. |
| `HyphenatedServerIsNotRecovered`, `UnderscoredServerIsNotRecovered` | Counterexamples: see "Findings". |

Within one set of rules, the tool's own name beats its capability, which beats `*`. This is part of the spec (`MatchSpec`) that `matchRule` is proved to implement.

### `src/unattended.ts`: writes in unattended runs

Proofs: `verification/dafny/src/unattended.dfy`, 6 obligations. The contracts are written in the TypeScript, next to the code.

- `capabilityCeiling` keeps exactly the grants for declared capabilities, unchanged. A grant can never widen what was declared.
- `decideUnattendedWrite` allows a write only when its capability is declared **and** the grant is `allow`. An undeclared write is refused as `undeclared` whatever the grant. Declared and denied is refused as `denied`. Declared with no answer goes to `ask`.

### `src/approvals.ts`: one approval's lifecycle

Model: `verification/dafny/models/standalone/approvalBroker.dfy` (11 obligations). The broker is async, so this is a **model**, transcribed by hand. Each operation on an approval runs under its lock, and `ApprovalStore.settle` is atomic and refuses a record that is no longer open, so each is one atomic step. A tool runs in one of two places: in `recheckAndAuthorize` (deferred approvals), or in a blocking ask's caller once it is released as approved.

| Result | Says |
|---|---|
| `AtMostOnce` | Whatever sequence of answers, rechecks, timeouts and aborts an approval sees, its tool runs at most once in all, and only once the approval is approved. |
| `SettledIsFinal` | An approval that has left `open` keeps its outcome. |
| `DeclinedNeverRuns` | A declining answer, or a refusal at recheck, means the tool never runs. |
| invariant | The broker runs a tool only for a deferred approval, after the live permission (not `deny`), the stored arguments' digest, the tool's presence and its arguments' validity have all been checked. A caller waits only on a blocking approval and is released with its outcome. |
| `BeforeTheFixABlockingApprovalRanTwice` | The finding below. |

Mutations: dropping the new mode check, or letting a settled approval be answered again, each fail. Not modelled: choice ids (`findByChoiceId` is taken to return the approval a choice was minted for, as `InMemoryApprovalStore` does) and the digest function.

### `src/screenDecision.ts`: what a screen decides

Proofs: `verification/dafny/src/screenDecision.dfy`, 16 obligations. `screen` (in `screen.ts`) now gets its decision from three small functions there: `settles` (does a cascade stop after this pass), `combinePasses` (the passes that ran, OR-ed), and `decideScreen`. The contracts are written in the TypeScript.

| Result | Says |
|---|---|
| `decideScreen` contract | `allow` exactly when no pass flagged, none is inconclusive, and no other content filter matched. A content-filter match is always `block`. An outcome that depends on missing answers gives `onInconclusive` (`error` means throw), never `allow` and never `observe`. A flag gives `observe` for operator and agent text, `quarantine` for tool output unless `onToolOutputInjection` is `block`, and `block` otherwise. |
| `combinePasses` contract | Flagged if any pass flagged; inconclusive only if none flagged and one was inconclusive. |
| `AbstentionNeverPasses`, `AllowNeedsEveryPassClean` | Fail-closed, stated over any list of passes. |
| `MorePassesNeverAllow` | Another pass never turns a refusal into `allow`. |
| `InconclusiveFirstPassIsNotClearedBySecond` | A clean second pass after an inconclusive first does not allow. |
| `CascadeKeepsTheFlag`, `CascadeStopOnContentBlockKeepsTheDecision`, `CascadeStopOnFlagKeepsABlock` | What the cascade's early stop preserves. |
| `CascadeStopOnFlagCanSkipAContentBlock` | What it does not: see "Findings". |

Mutations: checking the flag before the content filter, letting an inconclusive outcome allow, stopping a cascade on an inconclusive pass, and reporting a flagged outcome as inconclusive each fail. `tests/screenDecision.test.ts` checks `decideScreen` against the code it replaced on all 192 combinations of its inputs.

### `src/techniques.ts`: the two-reading rule in `aggregate`

Model: `verification/dafny/models/standalone/twoReadings.dfy` (35 obligations). `aggregate` votes twice, with every missing answer read as a flag scoring 1 and as clean scoring 0, and lets the outcome stand when the two readings agree. The model proves the documented claim for the built-in aggregators (`any`, `all`, and the score rules with `max`, `mean` or `min`, strict or not):

| Result | Says |
|---|---|
| `AgreeingReadingsAreSound` | When the readings agree, every answer the providers could have given (any flag, any score from 0 to 1) gives that vote. |
| `DisagreeingReadingsAreGenuine` | When they disagree, both outcomes are possible, so `inconclusive` is never over-cautious. |
| `OneFlagDecidesAny`, `OneCleanDecidesAll` | The documented special cases. |
| `NonMonotoneVoteBreaksTheRule` | Why a function aggregator must be monotone, as its documentation asks: "exactly one flag" with two missing answers gives "not flagged" from both readings, yet one flag and one clean would flag. |

The proof rests on each built-in vote being monotone. It assumes scores are in [0, 1] (the score rules throw otherwise) and at least one assessment. Mutations: reading a missing flag as scoring 0.9, or a missing clean as scoring 0.5, fail. `tests/screenDecision.test.ts` checks the real `aggregate` the same way: for 300 random sets of answers under 26 aggregators, it fills the missing answers in every way from a grid of flags and scores.

### Lean

The pure kernels are also proved in Lean 4 with Velvet, from LemmaScript's Lean backend: an independent check of the same contracts, with a different prover and no SMT solver. `lsc gen --backend=lean` writes `src/<file>.types.lean` and `src/<file>.def.lean` beside the TypeScript; the proofs are `src/<file>.proof.lean`; `verification/lean/lakefile.lean` builds them.

| Proof | Covers |
|---|---|
| `src/screenDecision.proof.lean` | `settles`, `decideScreen` and `combinePasses` (its loop invariants included): every contract above. |
| `src/unattended.proof.lean` | `decideUnattendedWrite`, for any `capabilityFor` (it is opaque in Lean). |

Mutations: reporting a flagged outcome as inconclusive, or letting a flag win over a content-filter match, each break the Lean proof. The lemmas stated only in the Dafny files (for example `CascadeStopOnFlagCanSkipAContentBlock`) are not repeated in Lean.

## What is trusted

A proof is only as good as what it assumes. These are the assumptions:

1. **`ownRule` (an extern).** The proofs assume that `Object.hasOwn(rules, key) ? rules[key] : undefined` returns the rule stored under `key`, with no inherited keys. LemmaScript cannot model `Object.hasOwn`. `tests/permissions.test.ts` checks that `toString` and `constructor` are not rules.
2. **Rule values are modes.** The model types every rule value as `allow | ask | deny`. Values outside that set (from unvalidated JSON) are outside the proof. `solenoid-engine` validates settings rules with `z.enum(PERMISSION_MODES)`.
3. **The toolchain.** LemmaScript is a tech preview. It is pinned to commit `6410615` with `verification/lemmascript.patch` applied (Record element assignment, needed by `capabilityCeiling`; not yet upstream). Dafny 4.11.0 and Z3 4.12.1 are also trusted, and for the Lean proofs Lean 4.35.0, Velvet 2 (pinned in `scripts/verify-lean.sh`) and Mathlib.
4. **The string model.** Strings are modelled as sequences of Unicode scalar values, not UTF-16 code units. The capability theorems search for `_` and `-`. Those are single code units, so the results hold either way.

Checked so far: `lemma Vacuity() ensures false` does not verify against these files, so the axioms are consistent. The proofs also fail when the code is mutated: putting the agent's rule before the person's fails, and leaving the global layer out of the deny scan fails.

## Not verified

| Code | Why |
|---|---|
| `withPermissions`, `withUnattendedPermissions`, `authorizeTool` | Higher-order and `async` glue around the verified decisions. LemmaScript cannot model `await` or returned closures. Covered by tests. |
| `trust.ts` `actionFor` | LemmaScript cannot yet model a `Record` keyed by a string-literal union. |
| `screen.ts` (rest) | Segmenting, calling providers, and building the result record. A provider that throws, or assessments that cannot be aggregated, become `ScreeningError` (`provider_failed`, `invalid_assessment`); tests cover these. The decision is proved (above). |
| function aggregators | Arbitrary user code. The two-reading rule is sound only for monotone ones (proved above). |
| `llmJudge.ts`, `modelArmor.ts`, `techniques.ts` segmenting, `authoredText.ts` | Model and network calls. Out of model. |

## Code changes made for verification

All behaviour-preserving. Tests, typecheck and smoke pass.

- `permissions.ts`: the own-property lookup moved into `ownRule`. `RuleMatch` is a named interface. `PermissionMode` is written as the literal union, with `PERMISSION_MODES` checked against it by `satisfies`. `PermissionRules` is written as an index signature, the same type. `match?.mode === "deny"` became `match !== undefined && match.mode === "deny"`.
- `unattended.ts`: `capabilityCeiling` takes `PermissionRules`, the same type it took before.
- `screenDecision.ts`: `decide` is named `decideScreen`, since `decide` is a Lean built-in. The loop states its measure (`//@ decreases`), which Lean's total-correctness mode needs.
- `screen.ts`: the decision, the cascade's stop condition, and how passes combine moved into `screenDecision.ts`. Each pass now records whether any assessment matched another content filter. `tests/screenDecision.test.ts` compares `decideScreen` with the old code on every input.

## Findings

**A capability-level deny does not cover every tool of an MCP server.** `solenoid-engine` names MCP tools `<server>_<tool>`, but keeps a tool name as it is when it already starts with `<server>_` or `<server>-` (`mcpToolName`, verified there). `capabilityFor` cuts at the first `_`, else the first `-`. So a tool's capability is not always `<server>.write`:

| Server | Tool as the server names it | Engine name | Capability |
|---|---|---|---|
| `my_server` | `x` | `my_server_x` | `my.write` |
| `google-calendar` | `google-calendar-delete` | `google-calendar-delete` | `google.write` |
| `calendar` | `calendar-delete_event` | `calendar-delete_event` | `calendar-delete.write` |

Under `{"calendar.write": "deny", "*": "allow"}`, the third tool resolves to **allow** (checked at runtime). The server chooses its own tool names, so a server can step outside a deny written for its capability without any help. Rules keyed by the exact tool name, and grants in unattended runs (which refuse an undeclared capability), are not affected: there the mismatch refuses rather than allows.

What is proved: `NamespacedToolCapability` and `HyphenatedToolCapability` give the conditions under which the capability *is* `<server>.write`. `HyphenatedServerIsNotRecovered` and `UnderscoredServerIsNotRecovered` prove the first two rows for every name of their shape. Status: open. A fix needs a choice: carry the capability on the tool where the server is known, or change how tools are named, or constrain server names. The first two change what existing rules match.

**Fixed: `recheckAndAuthorize` ran a blocking approval's tool, and so did its caller.** A blocking approval's caller is waiting to run the tool itself once the approval is approved. `recheckAndAuthorize` did not look at the mode, so answering a blocking approval through it settled it approved, ran the tool there, and released the waiting caller as approved, which ran it again. Now `recheckAndAuthorize` refuses a blocking approval with `NOT_WAITING` (a code that was declared but unused) and leaves it open, to be answered with `answerChoice`. `solenoid-engine` does not use the broker, so this is a hazard for host code. Tested in `tests/approvals.test.ts`; the model's `BeforeTheFixABlockingApprovalRanTwice` shows the two runs.

**Noted, by design: after a flagged first pass, a cascade never looks for a content-filter match.** A cascade stops after a pass that flags or matches another content filter. That never changes whether the text is flagged (`CascadeKeepsTheFlag`). But a content-filter match that only the second pass's windows would have found is never looked for. Where a flag already blocks, nothing changes (`CascadeStopOnFlagKeepsABlock`). Where it does not, it does: on operator or agent text, where a flag only observes, and on tool output, where it quarantines, that match would have blocked (`CascadeStopOnFlagCanSkipAContentBlock`). `tests/screenDecision.test.ts` shows it through `screen`. The cascade is documented as a prompt-injection setup that saves a second pass on flagged text, so this follows from the design. It is recorded because a reader of "a content filter's match blocks whatever the passes say" might expect otherwise.
