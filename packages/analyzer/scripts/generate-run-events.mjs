import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { pathToFileURL } from "node:url";

import Ajv from "ajv";
import standalone from "ajv/dist/standalone/index.js";

// The build passes a fresh staging directory, so no previous distribution is required.
const output = process.argv[2];
if (!output) throw new Error("Provide the staged validator output path.");
const schema = new URL("./run-schemas.js", pathToFileURL(output));
const { runEventSchema, runFinalSchema, runIpcSchema } = await import(schema.href);
const ajv = new Ajv({ code: { esm: true, source: true, lines: true }, ownProperties: true, messages: false, discriminator: true, inlineRefs: false });
function tagged(schema, propertyName) {
  return { ...schema, type: "object", discriminator: { propertyName } };
}
ajv.addSchema(tagged(runEventSchema, "type"), "event");
ajv.addSchema(tagged(runFinalSchema, "kind"), "final");
const ipcSchema = JSON.parse(JSON.stringify(runIpcSchema, (_key, value) =>
  value === runEventSchema ? { $ref: "event" } : value === runFinalSchema ? { $ref: "final" } : value));
ajv.addSchema(tagged(ipcSchema, "type"), "ipc");
const generated = standalone(ajv, { validateEvent: "event", validateFinal: "final", validateIpc: "ipc" });
if (/\brequire\(|\bimport\s/u.test(generated)) throw new Error("Run validators must be self-contained.");
const file = basename(output);
await mkdir(dirname(output), { recursive: true });
await writeFile(output, generated + "//# sourceMappingURL=" + file + ".map\n");
await writeFile(output + ".map", JSON.stringify({
  version: 3, file, sources: ["generated/" + file], sourcesContent: [generated], names: [],
  mappings: "AAAA" + ";AACA".repeat(generated.split("\n").length - 1),
}));
