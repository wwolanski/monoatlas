import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { observeStyleExportProfile } from "#src/features/analysis/infrastructure/checks/ui-style-profile.js";

describe("static CSS Module export profile", () => {
  it("recognizes the declared Vite convention and reports incompatible or dynamic configuration", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "matlas-style-profile-"));
    try {
      const file = path.join(root, "vite.config.ts");
      fs.writeFileSync(file, `export default defineConfig({ css: { modules: { localsConvention: 'camelCaseOnly' } } });`);
      expect(observeStyleExportProfile(root, ".", "camel-case-only")).toEqual([]);
      expect(observeStyleExportProfile(root, ".", "as-is")).toEqual([expect.stringContaining("differs")]);
      fs.writeFileSync(file, `export default defineConfig({ css: { modules: { localsConvention: compute() } } });`);
      expect(observeStyleExportProfile(root, ".", "as-is")).toEqual([expect.stringContaining("cannot be statically established")]);
      fs.writeFileSync(file, `export default defineConfig({ plugins: [{ name: 'custom', transform() {} }] });`);
      expect(observeStyleExportProfile(root, ".", "as-is")).toEqual([expect.stringContaining("plugin effects")]);
      fs.writeFileSync(file, `export default defineConfig({ css: { transformer: 'lightningcss' } });`);
      expect(observeStyleExportProfile(root, ".", "as-is")).toEqual([expect.stringContaining("selected CSS transformer")]);
      fs.writeFileSync(file, `export default defineConfig({ css: { transformer: 'postcss' } });`);
      expect(observeStyleExportProfile(root, ".", "as-is")).toEqual([]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
