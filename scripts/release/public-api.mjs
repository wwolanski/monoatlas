import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Extractor, ExtractorConfig } from "@microsoft/api-extractor";
import { declarationEntries } from "./packed-artifacts.mjs";

const baseline = path.join(import.meta.dirname, "baselines/api");

function digest(filename) {
  const text = fs.readFileSync(filename, "utf8").replaceAll("\r\n", "\n");
  return createHash("sha256").update(text).digest("hex");
}

export function reviewDeclarations(consumer, manifests, writeReports = false) {
  const output = path.join(consumer, "api");
  fs.mkdirSync(output);
  const reports = {};
  for (const manifest of manifests) {
    const projectFolder = path.join(consumer, "node_modules", manifest.name);
    for (const [target, conditions] of declarationEntries(manifest)) {
      const reportName = manifest.name.split("/").at(-1) + "-" + path.basename(target, ".d.ts");
      const filename = reportName + ".api.md";
      assert.ok(!reports[filename], `Duplicate API report ${filename}`);
      const mainEntryPointFilePath = path.resolve(projectFolder, target);
      const config = {
        projectFolder, mainEntryPointFilePath, newlineKind: "lf",
        compiler: { overrideTsconfig: {
          compilerOptions: { module: "NodeNext", target: "ES2024", strict: true, types: ["node"] },
          files: [mainEntryPointFilePath],
        } },
        apiReport: { enabled: true, reportFileName: filename, reportFolder: output, reportTempFolder: path.join(output, "temp") },
        messages: {
          compilerMessageReporting: { default: { logLevel: "error" } },
          // Existing JS uses JSDoc parameter syntax. Keep all diagnostics visible in the report.
          tsdocMessageReporting: { default: { logLevel: "warning", addToApiReportFile: true } },
          extractorMessageReporting: { "ae-missing-release-tag": { logLevel: "warning", addToApiReportFile: true } },
        },
        docModel: { enabled: false },
        dtsRollup: { enabled: false },
        tsdocMetadata: { enabled: false },
      };
      const configPath = path.join(projectFolder, "api-extractor.json");
      fs.writeFileSync(configPath, JSON.stringify(config));
      const result = Extractor.invoke(ExtractorConfig.loadFileAndPrepare(configPath), { localBuild: true });
      assert.ok(result.succeeded, `Could not extract ${target}`);
      reports[filename] = { target, conditions, sha256: digest(path.join(output, filename)) };
    }
  }
  fs.writeFileSync(path.join(output, "entries.json"), JSON.stringify(reports, null, 2) + "\n");
  if (writeReports) fs.mkdirSync(baseline, { recursive: true });
  for (const filename of [...Object.keys(reports), "entries.json"]) {
    const actual = path.join(output, filename);
    const expected = path.join(baseline, filename);
    if (writeReports) fs.copyFileSync(actual, expected);
    assert.ok(fs.existsSync(expected), `Missing API review for ${filename}`);
    assert.equal(digest(expected), digest(actual), `Public API changed in ${filename}. Review the signature and its consumer fixture.`);
  }
  assert.deepEqual(fs.readdirSync(baseline).filter(file => file.endsWith(".api.md")).sort(), Object.keys(reports).sort(), "Stale API report");
  return reports;
}
