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
import { capabilityFor } from "./permissions.js";
/**
 * The person's standing answers for one run, limited to what the skill
 * declared: a grant for a capability the skill did not declare is dropped.
 */
export function capabilityCeiling(declared, grants) {
    const allowed = new Set(declared);
    const limited = {};
    for (const [capability, mode] of Object.entries(grants)) {
        if (allowed.has(capability))
            limited[capability] = mode;
    }
    return limited;
}
/**
 * Read the table for one write. `grant` is the person's standing answer for
 * the capability, or undefined (or `ask`) when they have not given one.
 */
export function decideUnattendedWrite(tool, declared, grant) {
    const capability = capabilityFor(tool);
    if (!declared.includes(capability))
        return { outcome: "refuse", capability, reason: "undeclared" };
    if (grant === "allow")
        return { outcome: "allow", capability };
    if (grant === "deny")
        return { outcome: "refuse", capability, reason: "denied" };
    return { outcome: "ask", capability };
}
/** What the model is told when a write is refused without being asked. */
export function unattendedRefusalMessage(tool, capability, reason) {
    const why = reason === "undeclared"
        ? `This task does not declare "${capability}", so ${tool} cannot run here.`
        : `"${capability}" is denied for this run, so ${tool} cannot run here.`;
    return `${why} NOTHING WAS WRITTEN and nothing changed. Do not call it again and do not try another way to make the same change. Carry on with the rest of the task, and say in your result that this was not done.`;
}
/**
 * Put the unattended table in front of `ask`. Allow and refuse are answered
 * here; a declared write with no answer goes on to `ask`, which is expected to
 * pause the run until a person decides.
 */
export function withUnattendedPermissions(options, ask) {
    return async (request) => {
        if (request.kind === "read")
            return { allow: true };
        const declared = typeof options.declared === "function" ? options.declared() : options.declared;
        const capability = capabilityFor(request.tool);
        // An undeclared write is refused before the grant is read: a grant cannot
        // widen what the skill said it would do.
        const grant = declared.includes(capability) ? await options.grant(capability, request) : undefined;
        const decision = decideUnattendedWrite(request.tool, declared, grant);
        if (decision.outcome === "allow")
            return { allow: true };
        if (decision.outcome === "ask")
            return ask(request);
        return {
            allow: false,
            tell: options.formatRefused
                ? options.formatRefused(request, capability, decision.reason)
                : unattendedRefusalMessage(request.tool, capability, decision.reason),
        };
    };
}
