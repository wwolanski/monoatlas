import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

describe("web import map", () => {
  it("maps the production source alias for browser modules", () => {
    const html = fs.readFileSync(
      path.join(process.cwd(), "src/web/index.html"),
      "utf8",
    );
    const importMapSource = html.match(
      /<script type="importmap">([\s\S]*?)<\/script>/,
    )?.[1];

    expect(importMapSource).toBeDefined();
    expect(JSON.parse(importMapSource)).toEqual({
      imports: {
        "#src/": "/src/",
      },
    });
  });
});
