import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const write = (root, name, content) => {
  const filename = path.join(root, name);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, content);
};

/** Exercise Vite's actual CSS Modules transform and Chromium's actual cascade. */
export async function assertViteCssModuleBrowser(repository, root) {
  const webRequire = createRequire(path.join(repository, "apps/web/package.json"));
  const viteEntry = webRequire.resolve("vite");
  const playwrightEntry = webRequire.resolve("playwright");
  const { createServer } = await import(pathToFileURL(viteEntry).href);
  const playwright = await import(pathToFileURL(playwrightEntry).href);
  const chromium = playwright.chromium ?? playwright.default?.chromium;
  const reactEntry = webRequire.resolve("react");
  const reactDomEntry = webRequire.resolve("react-dom");
  const reactDomClientEntry = webRequire.resolve("react-dom/client");

  write(root, "index.html", '<!doctype html><meta charset="utf-8"><div id="root"></div><header id="header-portal"></header><aside id="body-portal"></aside>');
  write(root, "src/browser.module.css", [
    ".pad { padding-inline-start: 4px; }",
    ".compact-kebab { display: block; }",
    ".surface { color: rgb(20, 30, 40); }",
  ].join("\n"));
  write(root, "src/mobile.module.css", ".compact { border-inline-start: 2px solid rgb(70, 80, 90); }\n");
  write(root, "src/host.css", [
    ":root { --header-theme: rgb(11, 22, 33); --body-theme: rgb(44, 55, 66); }",
    "#header-portal { color: var(--header-theme); }",
    "#body-portal { color: var(--body-theme); }",
  ].join("\n"));
  const appSource = (first, second) => `
    import * as React from "react";
    import { createRoot } from "react-dom/client";
    import { createPortal } from "react-dom";
    import first from "./${first}.module.css";
    import second from "./${second}.module.css";
    import "./host.css";
    const { createContext, createElement, useContext, useEffect, useRef, useState } = React;
    const browserStyles = first.surface ? first : second;
    const mobileStyles = first.compact ? first : second;
    const PresentationContext = createContext("cards");
    const ThemeContext = createContext({ header: "", body: "" });
    const preferenceKey = "monoatlas.host.layout";
    let preferenceWrites = 0;
    const storageSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === preferenceKey) preferenceWrites++;
      return storageSetItem.call(this, key, value);
    };
    if (localStorage.getItem(preferenceKey) === null) localStorage.setItem(preferenceKey, "cards");
    const readPresentation = () => {
      if (window.matchMedia("(orientation: portrait)").matches) return "portrait";
      if (window.matchMedia("(max-width: 599px)").matches) return "overlay";
      if (window.matchMedia("(max-width: 1023px)").matches) return "tablet";
      return localStorage.getItem(preferenceKey) ?? "cards";
    };
    function HeaderPortal() {
      const presentation = useContext(PresentationContext);
      const theme = useContext(ThemeContext);
      return createElement("span", { id: "header-content", "data-presentation": presentation, "data-theme": theme.header }, "header portal");
    }
    function BodyPortal() {
      const presentation = useContext(PresentationContext);
      const theme = useContext(ThemeContext);
      return createElement("span", { id: "body-content", "data-presentation": presentation, "data-theme": theme.body }, "body portal");
    }
    function HostView({ preference, setPreference }) {
      const presentation = useContext(PresentationContext);
      const theme = useContext(ThemeContext);
      const [selection, setSelection] = useState("none");
      const [filter, setFilter] = useState("");
      const actionRef = useRef(null);
      useEffect(() => {
        document.body.dataset.presentation = presentation;
        document.body.dataset.preference = preference;
        document.body.dataset.preferenceWrites = String(preferenceWrites);
      }, [presentation, preference]);
      return createElement(React.Fragment, null,
        createElement("main", { id: "app", className: browserStyles.surface },
          createElement("div", { id: "component-shell", className: "component-shell " + presentation },
            createElement("div", { id: "cascade-target", className: browserStyles.pad + " " + mobileStyles.compact }, "target"),
            createElement("label", null, "Filter",
              createElement("input", { id: "filter", value: filter, onChange: (event) => setFilter(event.target.value) })),
            createElement("button", { id: "select-item", onClick: () => setSelection("order-42") }, "Select order"),
            createElement("button", { id: "action", ref: (node) => {
              actionRef.current = node;
              if (node) globalThis.__actionNode = actionRef.current;
            } }, "Keep focus"),
            createElement("button", { id: "use-list", onClick: () => setPreference("list") }, "Use list"),
            createElement("output", { id: "state", "data-selection": selection, "data-filter": filter }, selection + ":" + filter))),
        createPortal(createElement(HeaderPortal), document.querySelector("#header-portal")),
        createPortal(createElement(BodyPortal), document.querySelector("#body-portal")));
    }
    function HostProvider() {
      const [preference, setPreferenceState] = useState(localStorage.getItem(preferenceKey) ?? "cards");
      const [presentation, setPresentation] = useState(readPresentation);
      useEffect(() => {
        const queries = ["(max-width: 599px)", "(max-width: 1023px)", "(orientation: portrait)"].map((query) => window.matchMedia(query));
        const update = () => setPresentation(readPresentation());
        queries.forEach((query) => query.addEventListener("change", update));
        return () => queries.forEach((query) => query.removeEventListener("change", update));
      }, []);
      const setPreference = (value) => {
        localStorage.setItem(preferenceKey, value);
        setPreferenceState(value);
      };
      return createElement(ThemeContext.Provider, { value: { header: "header-theme", body: "body-theme" } },
        createElement(PresentationContext.Provider, { value: presentation },
          createElement(HostView, { preference, setPreference })));
    }
    window.__cssModuleExports = {
      pad: browserStyles.pad, compact: mobileStyles.compact, surface: browserStyles.surface,
      camelCaseConvention: browserStyles.compactKebab, hasDashedConvention: Object.hasOwn(browserStyles, "compact-kebab"),
    };
    createRoot(document.querySelector("#root")).render(createElement(HostProvider));
  `;
  write(root, "src/before.js", appSource("browser", "mobile"));
  write(root, "src/after.js", appSource("mobile", "browser"));
  write(root, "before.html", '<!doctype html><meta charset="utf-8"><div id="root"></div><header id="header-portal"></header><aside id="body-portal"></aside><script type="module" src="/src/before.js"></script>');
  write(root, "after.html", '<!doctype html><meta charset="utf-8"><div id="root"></div><header id="header-portal"></header><aside id="body-portal"></aside><script type="module" src="/src/after.js"></script>');
  write(root, "src/conflict-left.module.css", ".left { min-height: 26px; }\n");
  write(root, "src/conflict-right.module.css", ".right { min-height: 44px; }\n");
  for (const [name, first, second] of [["conflict-before", "left", "right"], ["conflict-after", "right", "left"]]) {
    write(root, `src/${name}.js`, `import first from './conflict-${first}.module.css';
      import second from './conflict-${second}.module.css';
      document.querySelector('#conflict').className = first.${first} + ' ' + second.${second};`);
    write(root, `${name}.html`, `<!doctype html><meta charset="utf-8"><button id="conflict" style="padding:0;border:0">target</button><script type="module" src="/src/${name}.js"></script>`);
  }

  const server = await createServer({
    root,
    configFile: false,
    logLevel: "error",
    css: { modules: { localsConvention: "camelCaseOnly" } },
    resolve: { alias: [
      { find: /^react$/, replacement: reactEntry },
      { find: /^react-dom$/, replacement: reactDomEntry },
      { find: /^react-dom\/client$/, replacement: reactDomClientEntry },
    ] },
    optimizeDeps: { include: ["react", "react-dom", "react-dom/client"] },
    server: { host: "127.0.0.1", port: 0, strictPort: false },
  });
  let browser;
  try {
    await server.listen();
    const address = server.httpServer.address();
    assert.ok(address && typeof address === "object", "Vite must expose its ephemeral port");
    browser = await chromium.launch({ headless: true });
    const exercise = async (entry) => {
      const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
      const pageErrors = [];
      const failedResponses = [];
      page.on("pageerror", (error) => pageErrors.push(error.message));
      page.on("console", (message) => { if (message.type() === "error") pageErrors.push(message.text()); });
      page.on("response", (response) => {
        if (response.status() >= 400) failedResponses.push(response.text());
      });
      try {
        await page.goto(`http://127.0.0.1:${address.port}/${entry}.html`);
        await page.waitForSelector("#cascade-target", { timeout: 10000 }).catch(async (error) => {
          throw new Error(`React host ${entry} did not render: ${[...pageErrors, ...(await Promise.all(failedResponses)), error.message].join("; ")}`);
        });
        const moduleExports = await page.evaluate(() => globalThis.__cssModuleExports);
        assert.notEqual(moduleExports.pad, "pad", "Vite must return a transformed CSS Modules export");
        assert.notEqual(moduleExports.surface, "surface", "Vite must return a transformed CSS Modules export");
        assert.ok(moduleExports.camelCaseConvention, "camelCaseOnly must expose the transformed kebab class key");
        assert.equal(moduleExports.hasDashedConvention, false, "camelCaseOnly must omit the original dashed key");
        const cascade = await page.locator("#cascade-target").evaluate((element) => {
          const style = globalThis.getComputedStyle(element);
          return { padding: style.paddingInlineStart, border: style.borderInlineStartWidth };
        });
        assert.deepEqual(cascade, { padding: "4px", border: "2px" }, "each declaration must have one stable owner regardless of module import order");

        const portalThemes = await page.evaluate(() => ({
          header: { context: globalThis.document.querySelector("#header-content").dataset.theme, color: globalThis.getComputedStyle(globalThis.document.querySelector("#header-portal")).color },
          body: { context: globalThis.document.querySelector("#body-content").dataset.theme, color: globalThis.getComputedStyle(globalThis.document.querySelector("#body-portal")).color },
        }));
        assert.deepEqual(portalThemes, {
          header: { context: "header-theme", color: "rgb(11, 22, 33)" },
          body: { context: "body-theme", color: "rgb(44, 55, 66)" },
        }, "React context and two global theme values must cross their distinct portal targets");

        await page.getByRole("button", { name: "Select order" }).click();
        await page.getByRole("textbox", { name: "Filter" }).fill("architecture");
        await page.getByRole("button", { name: "Use list" }).click();
        const state = async () => page.locator("#state").evaluate((element) => ({
          selection: element.dataset.selection, filter: element.dataset.filter,
          preference: globalThis.document.body.dataset.preference, writes: globalThis.document.body.dataset.preferenceWrites,
        }));
        assert.deepEqual(await state(), { selection: "order-42", filter: "architecture", preference: "list", writes: "2" });
        const action = page.getByRole("button", { name: "Keep focus" });
        await action.focus();
        await page.evaluate(() => { globalThis.__initialActionNode = globalThis.__actionNode; });

        const resize = async (width, height, expected) => {
          await page.setViewportSize({ width, height });
          await page.waitForFunction((mode) => globalThis.document.body.dataset.presentation === mode, expected);
          assert.deepEqual(await state(), { selection: "order-42", filter: "architecture", preference: "list", writes: "2" },
            `presentation update at ${width}x${height} must preserve component state and stored preference`);
          const stable = await page.evaluate(() => ({
            sameNode: globalThis.__initialActionNode === globalThis.__actionNode && globalThis.__actionNode === globalThis.document.querySelector("#action"),
            focused: globalThis.document.activeElement === globalThis.document.querySelector("#action"),
            semanticButton: globalThis.document.querySelector("#action").tagName.toLowerCase() === "button",
            wrapperClass: globalThis.document.querySelector("#component-shell").className,
          }));
          assert.equal(stable.sameNode, true, "wrapper class updates must keep the same referenced action element");
          assert.equal(stable.focused, true, "wrapper class updates must preserve focus");
          assert.equal(stable.semanticButton, true, "wrapper class updates must preserve the native button role");
          assert.equal(await page.getByRole("button", { name: "Keep focus" }).count(), 1,
            "the accessible button role must remain available after each update");
          assert.ok(stable.wrapperClass.includes(expected), "presentation should update the wrapper class");
        };
        await resize(599, 400, "overlay");
        await resize(600, 400, "tablet");
        await resize(1023, 600, "tablet");
        await resize(1024, 600, "list");
        await resize(600, 900, "portrait");

        return { cascade, moduleExports, portalThemes, state: await state() };
      } finally {
        await page.close();
      }
    };
    const before = await exercise("before");
    const after = await exercise("after");
    assert.deepEqual(before.cascade, after.cascade, "both stylesheet import orders must render the same owned declarations");
    assert.deepEqual(before.moduleExports, after.moduleExports, "CSS Module export behavior must not depend on import order");
    const conflictingHeight = async (entry) => {
      const page = await browser.newPage();
      try {
        await page.goto(`http://127.0.0.1:${address.port}/${entry}.html`);
        await page.waitForFunction(() => globalThis.document.querySelector("#conflict").className.length > 0);
        return await page.locator("#conflict").evaluate((element) => globalThis.getComputedStyle(element).minHeight);
      } finally {
        await page.close();
      }
    };
    const conflict = { before: await conflictingHeight("conflict-before"), after: await conflictingHeight("conflict-after") };
    assert.deepEqual(new Set(Object.values(conflict)), new Set(["26px", "44px"]), "competing declarations depend on stylesheet import order");
    return { before: before.cascade.padding, after: after.cascade.padding, conflict, evidence: { before, after } };
  } finally {
    await browser?.close();
    await server.close();
  }
}
