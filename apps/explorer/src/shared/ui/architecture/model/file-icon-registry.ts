import type { fileIconArtwork } from "@explorer/shared/ui/architecture/model/file-icon-artwork.js";
import type { FileIconKind } from "@explorer/shared/ui/architecture/model/structure-icons.types.js";

const filenameDefaults = {
  "package.json": "npm",
  ".gitignore": "git",
  ".gitkeep": "git",
} as const satisfies Partial<Record<FileIconKind, keyof typeof fileIconArtwork>>;

const extensionDefaults = {
  ".ts": "typescript",
  ".tsx": "typescript-react",
  ".mts": "typescript",
  ".cts": "typescript",
  ".d.ts": "typescript-definition",
  ".d.mts": "typescript-definition",
  ".d.cts": "typescript-definition",
  ".js": "javascript",
  ".jsx": "javascript-react",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".json": "json",
  ".jsonc": "json",
  ".json5": "json",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".md": "markdown",
  ".mdx": "mdx",
  ".css": "css",
  ".scss": "scss",
  ".sass": "sass",
  ".less": "less",
  ".html": "html",
  ".htm": "html",
  ".xml": "xml",
  ".svg": "image",
  ".png": "image",
  ".jpg": "image",
  ".jpeg": "image",
  ".gif": "image",
  ".webp": "image",
  ".ico": "image",
  ".sh": "shell",
  ".bash": "shell",
  ".sql": "sql",
  ".graphql": "graphql",
  ".gql": "graphql",
  ".toml": "toml",
  ".py": "python",
  ".go": "go",
  ".rs": "rust",
  ".java": "java",
  ".txt": "text",
  ".log": "file-log",
  ".lock": "npm",
  ".dockerfile": "docker",
  ".config": "file-config",
  ".env": "file-config",
} as const satisfies Partial<Record<FileIconKind, keyof typeof fileIconArtwork>>;

const knownExtensions = Object.keys(extensionDefaults) as Array<keyof typeof extensionDefaults>;
const compoundExtensions = knownExtensions.filter((extension) => extension.includes(".", 1))
  .sort((left, right) => right.length - left.length);
const defaults = { ...extensionDefaults, ...filenameDefaults };

export const fileIconKinds: readonly FileIconKind[] = ["no-extension", ...Object.keys(defaults) as Array<keyof typeof defaults>];

export function isFileIconKind(value: unknown): value is FileIconKind {
  return value === "no-extension" || typeof value === "string" && value === value.toLowerCase() &&
    (Object.hasOwn(defaults, value) || /^\.[^./\\]+$/u.test(value));
}

export function fileIconKind(path: string): FileIconKind {
  const filename = path.replaceAll("\\", "/").split("/").at(-1)?.toLowerCase() ?? "";
  if (Object.hasOwn(filenameDefaults, filename)) return filename as keyof typeof filenameDefaults;
  const dot = filename.lastIndexOf(".");
  if (dot <= 0 || dot === filename.length - 1) return "no-extension";
  const compound = compoundExtensions.find((extension) => filename.length > extension.length && filename.endsWith(extension));
  return compound ?? `.${filename.slice(dot + 1)}`;
}

export function defaultFileIcon(fileType: FileIconKind): keyof typeof fileIconArtwork {
  return defaults[fileType as keyof typeof defaults] ?? "file";
}
