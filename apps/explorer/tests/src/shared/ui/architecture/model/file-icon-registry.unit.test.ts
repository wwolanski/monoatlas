import { expect, it } from "vitest";

import { defaultFileIcon, fileIconKind, isFileIconKind } from "@explorer/shared/ui/architecture/model/file-icon-registry.js";

it.each([
  ["src.d/client.TSX", ".tsx", "typescript-react"],
  ["src/model.D.TS", ".d.ts", "typescript-definition"],
  ["src/model.test.ts", ".ts", "typescript"],
  ["config.schema.JSON", ".json", "json"],
  ["package-lock.json", ".json", "json"],
  ["apps/client/package.json", "package.json", "npm"],
  [".gitignore", ".gitignore", "git"],
  ["src/empty/.gitkeep", ".gitkeep", "git"],
  ["README.", "no-extension", "file"],
  ["Dockerfile", "no-extension", "file"],
  [".editorconfig", "no-extension", "file"],
  ["assets/notes.DANÉ", ".dané", "file"],
])("resolves %s to a persistable %s file type with the %s icon", (path, fileType, icon) => {
  const resolved = fileIconKind(path);
  expect(resolved).toBe(fileType);
  expect(isFileIconKind(resolved)).toBe(true);
  expect(defaultFileIcon(resolved)).toBe(icon);
});
