import javascript from "@iconify-icons/vscode-icons/file-type-js.js";
import javascriptReact from "@iconify-icons/vscode-icons/file-type-reactjs.js";
import typescriptReact from "@iconify-icons/vscode-icons/file-type-reactts.js";
import typescript from "@iconify-icons/vscode-icons/file-type-typescript.js";
import typescriptDefinition from "@iconify-icons/vscode-icons/file-type-typescriptdef.js";

export const sourceCodeFileArtwork = {
  typescript, "typescript-react": typescriptReact, "typescript-definition": typescriptDefinition,
  javascript, "javascript-react": javascriptReact,
} as const;
