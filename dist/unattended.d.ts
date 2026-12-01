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
import { type PermissionMode } from "./permissions.js";
import type { ToolRequest, ToolVerdict } from "./toolGate.js";
/** Why a write was refused without anybody being asked. */
export type UnattendedRefusal = "undeclared" | "denied";
/** What the table says about one write, before anybody is asked. */
export type UnattendedDecision = {
    outcome: "allow";
    capability: string;
} | {
    outcome: "refuse";
    capability: string;
    reason: UnattendedRefusal;
} | {
    outcome: "ask";
    capability: string;
};
/**
 * The person's standing answers for one run, limited to what the skill
 * declared: a grant for a capability the skill did not declare is dropped.
 */
export declare function capabilityCeiling(declared: readonly string[], grants: Readonly<Record<string, PermissionMode>>): Record<string, PermissionMode>;
/**
 * Read the table for one write. `grant` is the person's standing answer for
 * the capability, or undefined (or `ask`) when they have not given one.
 */
export declare function decideUnattendedWrite(tool: string, declared: readonly string[], grant: PermissionMode | undefined): UnattendedDecision;
/** What the model is told when a write is refused without being asked. */
export declare function unattendedRefusalMessage(tool: string, capability: string, reason: UnattendedRefusal): string;
export interface UnattendedPermissionsOptions<Req extends ToolRequest = ToolRequest> {
    /** The writes the running skill declared. Read at each write. */
    declared: readonly string[] | (() => readonly string[]);
    /**
     * The person's standing answer for a capability, read at each write so an
     * answer given while the run is going applies to its next one.
     */
    grant: (capability: string, request: Req) => PermissionMode | undefined | Promise<PermissionMode | undefined>;
    /** Replaces the refusal wording. */
    formatRefused?: (request: Req, capability: string, reason: UnattendedRefusal) => string;
}
/**
 * Put the unattended table in front of `ask`. Allow and refuse are answered
 * here; a declared write with no answer goes on to `ask`, which is expected to
 * pause the run until a person decides.
 */
export declare function withUnattendedPermissions<Req extends ToolRequest = ToolRequest>(options: UnattendedPermissionsOptions<Req>, ask: (request: Req) => ToolVerdict | Promise<ToolVerdict>): (request: Req) => Promise<ToolVerdict>;
