import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

describe("web import map", () => {
  const readPage = (name) =>
    fs.readFileSync(path.join(process.cwd(), `src/web/${name}`), "utf8");

  it("maps the production source alias on both standalone pages", () => {
    for (const name of ["index.html", "structure.html"]) {
      const html = readPage(name);
      const importMapSource = html.match(
        /<script type="importmap">([\s\S]*?)<\/script>/,
      )?.[1];

      expect(importMapSource, name).toBeDefined();
      expect(JSON.parse(importMapSource), name).toEqual({
        imports: {
          "#src/": "/src/",
        },
      });
    }
  });

  it("keeps the rule catalog and architecture reference on separate pages", () => {
    const catalog = readPage("index.html");
    const structure = readPage("structure.html");

    expect(catalog).toContain("Quality rule catalog");
    expect(catalog).toContain('id="registry-table"');
    expect(catalog).not.toContain('id="reference-tree"');
    expect(catalog).not.toContain("./reference-tree.js");
    expect(catalog).toContain('<a href="./index.html" aria-current="page">Rules</a>');
    expect(catalog).toContain('<a href="./structure.html">Repository structure</a>');

    expect(structure).toContain("<title>RepoAtlas repository structure</title>");
    expect(structure).toContain('<h1>Repository structure</h1>');
    expect(structure).toContain('id="reference-tree"');
    expect(structure).toContain('src="./reference-tree.js"');
    expect(structure).not.toContain("./app.js");
    expect(structure).toContain('<a href="./structure.html" aria-current="page">Repository structure</a>');
  });
});
