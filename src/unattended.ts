/**
 * Unattended permissions
 *
 * What a write may do in a run nobody is watching. A skill declares the writes
 * it may attempt; a person grants or denies each one. Neither alone is enough:
 *
 *   not declared by the skill      refused, and the model is told
 *   declared, granted `allow`      runs
 *   declared, granted `deny`       refused
 *   declared, no answer yet        put to `ask`, which pauses the run
 *
 * A grant never widens what a skill declared (the ceiling), and a skill never
 * grants itself anything. Reads are never gated.
 */
import { capabilityFor, type PermissionMode, type PermissionRules } from "./permissions.js";
import type { ToolRequest, ToolVerdict } from "./toolGate.js";

/** Why a write was refused without anybody being asked. */
export type UnattendedRefusal = "undeclared" | "denied";

/** What the table says about one write, before anybody is asked. */
export type UnattendedDecision =
  | { outcome: "allow"; capability: string }
  | { outcome: "refuse"; capability: string; reason: UnattendedRefusal }
  | { outcome: "ask"; capability: string };

/**
 * The person's standing answers for one run, limited to what the skill
 * declared: a grant for a capability the skill did not declare is dropped.
 */
export function capabilityCeiling(
  declared: readonly string[],
  grants: PermissionRules,
): Record<string, PermissionMode> {
  //@ verify
  //@ contract Keeps exactly the grants for declared capabilities, unchanged; a grant can never widen what was declared.
  //@ ensures forall(c, c in \result ==> declared.includes(c) && c in grants && \result[c] === grants[c])
  //@ ensures forall(c, (c in grants && declared.includes(c)) ==> c in \result)
  const allowed = new Set(declared);
  const limited: Record<string, PermissionMode> = {};
  for (const [capability, mode] of Object.entries(grants)) {
    if (allowed.has(capability)) limited[capability] = mode;
  }
  return limited;
}

/**
 * Read the table for one write. `grant` is the person's standing answer for
 * the capability, or undefined (or `ask`) when they have not given one.
 */
export function decideUnattendedWrite(
  tool: string,
  declared: readonly string[],
  grant: PermissionMode | undefined,
): UnattendedDecision {
  //@ verify
  //@ contract A write runs only when the skill declared its capability and the person granted allow; undeclared is refused whatever the grant.
  //@ ensures \result.capability === capabilityFor(tool)
  //@ ensures \result.outcome === "allow" ==> declared.includes(capabilityFor(tool)) && grant === "allow"
  //@ ensures !declared.includes(capabilityFor(tool)) ==> \result.outcome === "refuse" && \result.reason === "undeclared"
  //@ ensures (declared.includes(capabilityFor(tool)) && grant === "deny") ==> \result.outcome === "refuse" && \result.reason === "denied"
  //@ ensures (declared.includes(capabilityFor(tool)) && grant !== "allow" && grant !== "deny") ==> \result.outcome === "ask"
  const capability = capabilityFor(tool);
  if (!declared.includes(capability)) return { outcome: "refuse", capability, reason: "undeclared" };
  if (grant === "allow") return { outcome: "allow", capability };
  if (grant === "deny") return { outcome: "refuse", capability, reason: "denied" };
  return { outcome: "ask", capability };
}

/** What the model is told when a write is refused without being asked. */
export function unattendedRefusalMessage(
  tool: string,
  capability: string,
  reason: UnattendedRefusal,
): string {
  const why =
    reason === "undeclared"
      ? `This task does not declare "${capability}", so ${tool} cannot run here.`
      : `"${capability}" is denied for this run, so ${tool} cannot run here.`;
  return `${why} NOTHING WAS WRITTEN and nothing changed. Do not call it again and do not try another way to make the same change. Carry on with the rest of the task, and say in your result that this was not done.`;
}

export interface UnattendedPermissionsOptions<Req extends ToolRequest = ToolRequest> {
  /** The writes the running skill declared. Read at each write. */
  declared: readonly string[] | (() => readonly string[]);
  /**
   * The person's standing answer for a capability, read at each write so an
   * answer given while the run is going applies to its next one.
   */
  grant: (
    capability: string,
    request: Req,
  ) => PermissionMode | undefined | Promise<PermissionMode | undefined>;
  /** Replaces the refusal wording. */
  formatRefused?: (request: Req, capability: string, reason: UnattendedRefusal) => string;
}

/**
 * Put the unattended table in front of `ask`. Allow and refuse are answered
 * here; a declared write with no answer goes on to `ask`, which is expected to
 * pause the run until a person decides.
 */
export function withUnattendedPermissions<Req extends ToolRequest = ToolRequest>(
  options: UnattendedPermissionsOptions<Req>,
  ask: (request: Req) => ToolVerdict | Promise<ToolVerdict>,
): (request: Req) => Promise<ToolVerdict> {
  return async (request: Req) => {
    if (request.kind === "read") return { allow: true };
    const declared = typeof options.declared === "function" ? options.declared() : options.declared;
    const capability = capabilityFor(request.tool);
    // An undeclared write is refused before the grant is read: a grant cannot
    // widen what the skill said it would do.
    const grant = declared.includes(capability) ? await options.grant(capability, request) : undefined;
    const decision = decideUnattendedWrite(request.tool, declared, grant);
    if (decision.outcome === "allow") return { allow: true };
    if (decision.outcome === "ask") return ask(request);
    return {
      allow: false,
      tell: options.formatRefused
        ? options.formatRefused(request, capability, decision.reason)
        : unattendedRefusalMessage(request.tool, capability, decision.reason),
    };
  };
}
