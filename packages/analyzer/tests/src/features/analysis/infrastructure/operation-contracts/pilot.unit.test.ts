import ts from "typescript";
import { describe, expect, it } from "vitest";

import { collectPilotFacts } from "#src/features/analysis/infrastructure/operation-contracts/pilot.js";
import { pilotEntrySchemas, evaluatePilot } from "#src/features/architecture/domain/operation-contracts/pilot.js";

function analyze(ruleId: string, file: string, source: string, entry: Parameters<typeof collectPilotFacts>[1]) {
  const absolute = `/virtual/${file}`;
  const sourceFile = ts.createSourceFile(absolute, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const options = { noResolve: true, types: [], noLib: ruleId !== "BOUNDARY-068", target: ts.ScriptTarget.Latest };
  const host = ts.createCompilerHost(options);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (name, version, ...rest) => name === absolute ? sourceFile : getSourceFile(name, version, ...rest);
  const program = ts.createProgram([absolute], options, host);
  const context = { cwd: "/virtual", testOnly: false, program, sourceFile, checker: program.getTypeChecker(), relative: () => file, source: () => sourceFile, resolve: () => null };
  return evaluatePilot(ruleId, entry, collectPilotFacts(ruleId, entry, context));
}

describe("operation-contract pilot rules", () => {
  it("recognizes managed Storage writes and leaves dynamic keys unknown", () => {
    const entry = { file: "src/ui/preferences.ts", keys: ["language"], writer: "src/infrastructure/preferences.ts" };
    const findings = analyze("BOUNDARY-068", entry.file,
      'localStorage.setItem("language", "pl"); localStorage.setItem(key, value); localStorage.setItem("expanded", "true");', entry);
    expect(findings).toEqual([
      { values: { caller: entry.file, key: "language", writer: entry.writer }, line: 1, column: 1 },
      expect.objectContaining({ unknown: expect.stringContaining("dynamic key") }),
    ]);
    expect(analyze("BOUNDARY-068", entry.file,
      'globalThis.localStorage?.setItem("language", value); window?.localStorage["setItem"]("language", value);', entry)).toHaveLength(2);
    expect(analyze("BOUNDARY-068", entry.writer,
      'window.localStorage.setItem("language", value);', { ...entry, writer: entry.writer })).toEqual([]);
    expect(analyze("BOUNDARY-068", entry.file,
      'export {}; const localStorage = fake; localStorage.setItem("language", value); foo.localStorage.setItem("language", value); window.localStorage.nested.setItem("language", value);', entry)).toEqual([]);
  });

  it("finds a dependent follow up in the same function and excludes view updates", () => {
    const file = "src/ui/teams-page.tsx";
    const entry = { file, mutations: ["createTeam"], operations: ["addMember"] };
    const dependent = analyze("PLACEMENT-005", file,
      'async function save() { const created = await createTeam(input); if (created.id) await addMember(created.id); setOpen(false); }', entry);
    expect(dependent).toHaveLength(1);
    expect(analyze("PLACEMENT-005", file,
      'async function save() { const result = await createTeam(input); await addMember(result.version); }', entry)).toHaveLength(1);
    expect(analyze("PLACEMENT-005", file,
      'async function save() { const result = await createTeam(input); if (result.ok) await addMember(input); }', entry)).toHaveLength(1);
    expect(analyze("PLACEMENT-005", file,
      'async function save() { await createTeam(input); await addMember(input); }', entry)).toEqual([]);
    expect(dependent[0]).toMatchObject({ values: { view: file, mutation: "createTeam", nextOperation: "addMember" }, line: 1 });
    expect(analyze("PLACEMENT-005", file,
      'async function save() { await createTeam(input); setOpen(false); navigate("/teams"); }', entry)).toEqual([]);
    expect(analyze("PLACEMENT-005", file,
      'async function save() { const result = await createTeam(input); if (result.id) await arbitraryHelper(); }', entry)).toEqual([]);
    expect(analyze("PLACEMENT-005", file,
      'async function save() { const result = await createTeam(input); const result2 = result; await addMember(result2.id); }', entry)).toEqual([]);
    expect(analyze("PLACEMENT-005", file,
      'async function save() { const result = await createTeam(input); const other = { id: 1 }; if (other.id) await addMember(other.id); }', entry)).toEqual([]);
  });

  it("requires a local reason for known production suppressions and excludes test files", () => {
    const entry = { file: "src/ui/view.tsx", rules: ["react-hooks/exhaustive-deps", "no-alert", "@ts-expect-error", "@ts-ignore"] };
    expect(analyze("QUALITY-003", entry.file,
      '// eslint-disable-next-line react-hooks/exhaustive-deps\nuseEffect(run, []);', entry)).toEqual([
      { values: { directive: "// eslint-disable-next-line react-hooks/exhaustive-deps", check: "react-hooks/exhaustive-deps" }, line: 1, column: 1 },
    ]);
    expect(analyze("QUALITY-003", entry.file,
      '// eslint-disable-next-line react-hooks/exhaustive-deps -- viewport reset is intentional\nuseEffect(run, []);', entry)).toEqual([]);
    expect(analyze("QUALITY-003", entry.file,
      '// Keep the map transform stable for this render.\n// eslint-disable-next-line no-alert\nalert("ok");', entry)).toEqual([]);
    expect(analyze("QUALITY-003", entry.file,
      '// This should not be adjacent.\n\n// eslint-disable-next-line no-alert\nalert("ok");', entry)).toHaveLength(1);
    expect(analyze("QUALITY-003", entry.file,
      '// This should not be adjacent.\nconst intervening = true;\n// eslint-disable-next-line no-alert\nalert("ok");', entry)).toHaveLength(1);
    expect(analyze("QUALITY-003", entry.file,
      'doWork(); // eslint-disable-line no-alert\n// @ts-expect-error this legacy value is narrowed below\nconst value: string = maybe;', entry)).toEqual([
      { values: { directive: "// eslint-disable-line no-alert", check: "no-alert" }, line: 1, column: 11 },
    ]);
    expect(analyze("QUALITY-003", entry.file,
      '// @ts-ignore\nconst value: string = maybe;', entry)).toEqual([
      { values: { directive: "// @ts-ignore", check: "@ts-ignore" }, line: 1, column: 1 },
    ]);
    expect(analyze("QUALITY-003", entry.file,
      '// @ts-expect-error\nconst value: string = maybe;', entry)).toHaveLength(1);
    expect(analyze("QUALITY-003", entry.file,
      '// @ts-expect-error legacy API still returns unknown\nconst value: string = maybe;', entry)).toEqual([]);
    expect(analyze("QUALITY-003", entry.file,
      '// @ts-ignore\nconst value: string = maybe;', { ...entry, rules: ["no-alert"] })).toEqual([]);
    expect(analyze("QUALITY-003", "src/ui/view.test.tsx",
      '// eslint-disable-next-line react-hooks/exhaustive-deps\nuseEffect(run, []);', entry)).toEqual([]);
  });

  it("provides closed per-rule schemas with required file declarations", () => {
    expect(Object.keys(pilotEntrySchemas).sort()).toEqual(["BOUNDARY-068", "PLACEMENT-005", "QUALITY-003"]);
    for (const schema of Object.values(pilotEntrySchemas)) {
      expect(schema.additionalProperties).toBe(false);
      expect(schema.required).toContain("file");
    }
  });
});
