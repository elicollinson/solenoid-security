import { describe, expect, test } from "bun:test";
import {
  capabilityCeiling,
  decideUnattendedWrite,
  unattendedRefusalMessage,
  withUnattendedPermissions,
  type PermissionMode,
  type ToolRequest,
  type ToolVerdict,
} from "../src/index.js";

const write = (tool: string): ToolRequest => ({ tool, kind: "write", args: {}, description: `${tool}.` });
const PAUSED: ToolVerdict = { allow: false, tell: "paused" };

/** A gate over `declared` and `grants`, recording what reached `ask`. */
function gate(declared: readonly string[], grants: Record<string, PermissionMode | undefined>) {
  const asked: string[] = [];
  const run = withUnattendedPermissions(
    { declared, grant: (capability) => grants[capability] },
    (request) => {
      asked.push(request.tool);
      return PAUSED;
    },
  );
  return { run, asked };
}

describe("the unattended table", () => {
  test("a write the skill did not declare is refused, whatever was granted", async () => {
    const { run, asked } = gate([], { "collections.write": "allow" });
    const verdict = await run(write("collections_save"));
    expect(verdict.allow).toBe(false);
    expect((verdict as { tell: string }).tell).toContain("does not declare");
    expect(asked).toEqual([]);
  });

  test("declared and allowed runs", async () => {
    const { run, asked } = gate(["collections.write"], { "collections.write": "allow" });
    expect(await run(write("collections_save"))).toEqual({ allow: true });
    expect(asked).toEqual([]);
  });

  test("declared and denied is refused without asking", async () => {
    const { run, asked } = gate(["collections.write"], { "collections.write": "deny" });
    const verdict = await run(write("collections_save"));
    expect(verdict.allow).toBe(false);
    expect((verdict as { tell: string }).tell).toContain("is denied");
    expect(asked).toEqual([]);
  });

  test("declared with no answer, or a standing ask, goes to ask", async () => {
    for (const grant of [undefined, "ask"] as const) {
      const { run, asked } = gate(["collections.write"], { "collections.write": grant });
      expect(await run(write("collections_save"))).toEqual(PAUSED);
      expect(asked).toEqual(["collections_save"]);
    }
  });

  test("a read is never gated, and its grant is never read", async () => {
    let read = 0;
    const run = withUnattendedPermissions(
      { declared: [], grant: () => { read++; return "deny"; } },
      () => PAUSED,
    );
    expect(await run({ tool: "collections_list", kind: "read", args: {}, description: "" })).toEqual({ allow: true });
    expect(read).toBe(0);
  });

  test("the grant for an undeclared capability is never read", async () => {
    let read = 0;
    const run = withUnattendedPermissions(
      { declared: ["okf.write"], grant: () => { read++; return "allow"; } },
      () => PAUSED,
    );
    expect((await run(write("calendar_create"))).allow).toBe(false);
    expect(read).toBe(0);
  });

  test("declared and grant are read at each write, so an answer given mid-run applies", async () => {
    let grant: PermissionMode | undefined;
    const run = withUnattendedPermissions({ declared: () => ["okf.write"], grant: () => grant }, () => PAUSED);
    expect(await run(write("okf_create"))).toEqual(PAUSED);
    grant = "allow";
    expect(await run(write("okf_create"))).toEqual({ allow: true });
  });

  test("an async grant is awaited", async () => {
    const run = withUnattendedPermissions(
      { declared: ["okf.write"], grant: async () => "allow" },
      () => PAUSED,
    );
    expect(await run(write("okf_create"))).toEqual({ allow: true });
  });

  test("formatRefused replaces the wording and is told why", async () => {
    const run = withUnattendedPermissions(
      {
        declared: ["okf.write"],
        grant: () => "deny",
        formatRefused: (request, capability, reason) => `${request.tool}/${capability}/${reason}`,
      },
      () => PAUSED,
    );
    expect(await run(write("okf_create"))).toEqual({ allow: false, tell: "okf_create/okf.write/denied" });
    expect(await run(write("calendar_create"))).toEqual({
      allow: false,
      tell: "calendar_create/calendar.write/undeclared",
    });
  });
});

describe("decideUnattendedWrite", () => {
  test("names the capability with each outcome", () => {
    expect(decideUnattendedWrite("okf_create", ["okf.write"], "allow")).toEqual({ outcome: "allow", capability: "okf.write" });
    expect(decideUnattendedWrite("okf_create", ["okf.write"], undefined)).toEqual({ outcome: "ask", capability: "okf.write" });
    expect(decideUnattendedWrite("okf_create", [], "allow")).toEqual({
      outcome: "refuse",
      capability: "okf.write",
      reason: "undeclared",
    });
  });
});

describe("capabilityCeiling", () => {
  test("a grant never widens what the skill declared", () => {
    expect(
      capabilityCeiling(["okf.write"], { "okf.write": "allow", "calendar.write": "allow", "github.write": "deny" }),
    ).toEqual({ "okf.write": "allow" });
  });

  test("a declared capability with no grant stays unanswered", () => {
    expect(capabilityCeiling(["okf.write", "calendar.write"], { "okf.write": "deny" })).toEqual({ "okf.write": "deny" });
  });
});

describe("the refusal the model reads", () => {
  test("says nothing was written and not to try again", () => {
    for (const reason of ["undeclared", "denied"] as const) {
      const text = unattendedRefusalMessage("okf_create", "okf.write", reason);
      expect(text).toContain("NOTHING WAS WRITTEN");
      expect(text).toContain("Do not call it again");
    }
  });
});
