# Verification

Parts of this package are formally verified with [LemmaScript](https://github.com/midspiral/LemmaScript) and [Dafny](https://dafny.org). LemmaScript translates annotated TypeScript into Dafny, and Dafny proves the annotations. The TypeScript that ships is the code that is proved: only `//@` comments were added, plus the small behaviour-preserving changes listed under "Code changes".

```bash
scripts/verify-proofs.sh        # needs node, git, Dafny 4.11.0 and Z3 4.12.1 on PATH
```

CI runs the same command (`.github/workflows/proofs.yml`) and fails if a committed generated file is out of date.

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

## What is trusted

A proof is only as good as what it assumes. These are the assumptions:

1. **`ownRule` (an extern).** The proofs assume that `Object.hasOwn(rules, key) ? rules[key] : undefined` returns the rule stored under `key`, with no inherited keys. LemmaScript cannot model `Object.hasOwn`. `tests/permissions.test.ts` checks that `toString` and `constructor` are not rules.
2. **Rule values are modes.** The model types every rule value as `allow | ask | deny`. Values outside that set (from unvalidated JSON) are outside the proof. `solenoid-engine` validates settings rules with `z.enum(PERMISSION_MODES)`.
3. **The toolchain.** LemmaScript is a tech preview. It is pinned to commit `6410615` with `verification/lemmascript.patch` applied (Record element assignment, needed by `capabilityCeiling`; not yet upstream). Dafny 4.11.0 and Z3 4.12.1 are also trusted.
4. **The string model.** Strings are modelled as sequences of Unicode scalar values, not UTF-16 code units. The capability theorems search for `_` and `-`. Those are single code units, so the results hold either way.

Checked so far: `lemma Vacuity() ensures false` does not verify against these files, so the axioms are consistent. The proofs also fail when the code is mutated: putting the agent's rule before the person's fails, and leaving the global layer out of the deny scan fails.

## Not verified

| Code | Why |
|---|---|
| `withPermissions`, `withUnattendedPermissions`, `authorizeTool` | Higher-order and `async` glue around the verified decisions. LemmaScript cannot model `await` or returned closures. Covered by tests. |
| `trust.ts` `actionFor` | LemmaScript cannot yet model a `Record` keyed by a string-literal union. |
| `screen.ts` | Planned: the screening cascade's decisions, including fail-closed on errors. |
| `llmJudge.ts`, `modelArmor.ts`, `techniques.ts`, `authoredText.ts` | Model and network calls. Out of model. |

## Code changes made for verification

All behaviour-preserving. Tests, typecheck and smoke pass.

- `permissions.ts`: the own-property lookup moved into `ownRule`. `RuleMatch` is a named interface. `PermissionMode` is written as the literal union, with `PERMISSION_MODES` checked against it by `satisfies`. `PermissionRules` is written as an index signature, the same type. `match?.mode === "deny"` became `match !== undefined && match.mode === "deny"`.
- `unattended.ts`: `capabilityCeiling` takes `PermissionRules`, the same type it took before.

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
