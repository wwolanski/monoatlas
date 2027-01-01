import { dataFileArtwork } from "@web/shared/ui/architecture/model/file-icon-artwork/data.js";
import { languageFileArtwork } from "@web/shared/ui/architecture/model/file-icon-artwork/languages.js";
import { markupFileArtwork } from "@web/shared/ui/architecture/model/file-icon-artwork/markup.js";
import { otherFileArtwork } from "@web/shared/ui/architecture/model/file-icon-artwork/other.js";
import { sourceCodeFileArtwork } from "@web/shared/ui/architecture/model/file-icon-artwork/source-code.js";
import { toolFileArtwork } from "@web/shared/ui/architecture/model/file-icon-artwork/tools.js";

export const fileIconArtwork = {
  file: otherFileArtwork.file,
  typescript: sourceCodeFileArtwork.typescript,
  "typescript-react": sourceCodeFileArtwork["typescript-react"],
  "typescript-definition": sourceCodeFileArtwork["typescript-definition"],
  javascript: sourceCodeFileArtwork.javascript,
  "javascript-react": sourceCodeFileArtwork["javascript-react"],
  json: dataFileArtwork.json,
  "json-schema": dataFileArtwork["json-schema"],
  yaml: dataFileArtwork.yaml,
  markdown: markupFileArtwork.markdown,
  mdx: markupFileArtwork.mdx,
  css: markupFileArtwork.css,
  scss: markupFileArtwork.scss,
  sass: markupFileArtwork.sass,
  less: markupFileArtwork.less,
  html: markupFileArtwork.html,
  xml: markupFileArtwork.xml,
  image: otherFileArtwork.image,
  shell: otherFileArtwork.shell,
  docker: toolFileArtwork.docker,
  git: toolFileArtwork.git,
  npm: toolFileArtwork.npm,
  vite: toolFileArtwork.vite,
  eslint: toolFileArtwork.eslint,
  prettier: toolFileArtwork.prettier,
  sql: dataFileArtwork.sql,
  graphql: dataFileArtwork.graphql,
  toml: dataFileArtwork.toml,
  python: languageFileArtwork.python,
  go: languageFileArtwork.go,
  rust: languageFileArtwork.rust,
  java: languageFileArtwork.java,
  text: otherFileArtwork.text,
  license: otherFileArtwork.license,
  "file-log": otherFileArtwork["file-log"],
  playwright: toolFileArtwork.playwright,
  vitest: toolFileArtwork.vitest,
  "file-config": otherFileArtwork["file-config"],
} as const;
