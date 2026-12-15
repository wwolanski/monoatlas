import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test as playwrightTest, type Page as PlaywrightPage } from "@playwright/test";
import { createServer as createViteServer } from "vite";

type PrivateServer = { baseURL: string; identityURL: string; token: string };
type TestFixtures = { privatePlaywrightEndpoint: void; page: PlaywrightPage };
type WorkerFixtures = { privatePlaywrightServer: PrivateServer };

const webRoot = path.resolve(fileURLToPath(new URL("../../../../apps/web", import.meta.url)));

async function confirmReleased(baseURL: string): Promise<void> {
  const { port } = new URL(baseURL);
  await new Promise<void>((resolve, reject) => {
    const connection = net.createConnection({ host: "127.0.0.1", port: Number(port) });
    connection.setTimeout(1_000);
    connection.once("connect", () => {
      connection.destroy();
      reject(new Error(`Private Playwright endpoint ${baseURL} remained available after cleanup.`));
    });
    connection.once("error", (error) => {
      connection.destroy();
      if (error instanceof Error && "code" in error && error.code === "ECONNREFUSED") resolve();
      else reject(error);
    });
    connection.once("timeout", () => {
      connection.destroy();
      reject(new Error(`Could not confirm cleanup of ${baseURL}: connection timed out.`));
    });
  });
}

const test = playwrightTest.extend<TestFixtures, WorkerFixtures>({
  privatePlaywrightServer: [async ({ browser }, provide) => {
    const token = randomUUID();
    const identityPath = `/__monoatlas_playwright_ready__/${token}`;
    const cacheDir = await mkdtemp(path.join(tmpdir(), "monoatlas-playwright-vite-"));
    let vite: Awaited<ReturnType<typeof createViteServer>> | undefined;
    let listener: NonNullable<Awaited<ReturnType<typeof createViteServer>>["httpServer"]> | undefined;
    let baseURL: string | undefined;
    let selectedPort: number | undefined;

    try {
      for (let attempt = 0; attempt < 8; attempt++) {
        selectedPort = randomInt(49_152, 65_536);
        vite = await createViteServer({
          root: webRoot,
          cacheDir,
          server: { host: "127.0.0.1", port: selectedPort, strictPort: true },
          plugins: [{
            name: "monoatlas-playwright-run-identity",
            configureServer(server) {
              server.middlewares.use((request, response, next) => {
                if (request.url !== identityPath) return next();
                response.statusCode = 200;
                response.setHeader("content-type", "text/plain; charset=utf-8");
                response.end(`monoatlas-playwright:${token}`);
              });
            },
          }],
        });
        try {
          await vite.listen();
          break;
        } catch (error) {
          await vite.close();
          vite = undefined;
          if (error instanceof Error && /Port \d+ is already in use/.test(error.message)) continue;
          throw error;
        }
      }
      assert.ok(vite?.httpServer?.listening, "Could not bind an unoccupied private Playwright endpoint after eight attempts.");
      listener = vite.httpServer ?? undefined;
      assert.ok(listener, "Vite must expose its private HTTP server.");

      const address = listener.address();
      assert.ok(address && typeof address === "object", "The private Vite server must own a TCP endpoint.");
      assert.equal(address.address, "127.0.0.1", "The Playwright server must bind to loopback only.");
      assert.equal(address.port, selectedPort, "Vite must bind the exact private port it was assigned.");
      baseURL = `http://127.0.0.1:${address.port}`;
      const identityURL = new URL(identityPath, baseURL).toString();
      const identityResponse = await fetch(identityURL, { signal: AbortSignal.timeout(3_000) });
      assert.equal(identityResponse.status, 200, "The endpoint must be served by this Playwright run.");
      assert.equal(await identityResponse.text(), `monoatlas-playwright:${token}`);

      const warmupContext = await browser.newContext();
      try {
        const warmupPage = await warmupContext.newPage();
        await warmupPage.goto(new URL("/structure", baseURL).toString());
        await warmupPage.locator('[data-page="structure"]').waitFor();
      } finally {
        await warmupContext.close();
      }

      await provide({ baseURL, identityURL, token });
    } finally {
      try {
        if (vite) await vite.close();
      } finally {
        try {
          if (baseURL) await confirmReleased(baseURL);
        } finally {
          await rm(cacheDir, { recursive: true, force: true });
        }
      }
    }
  }, { scope: "worker" }],

  privatePlaywrightEndpoint: [async ({ privatePlaywrightServer, request }, provide) => {
    const response = await request.get(privatePlaywrightServer.identityURL);
    expect(response.status()).toBe(200);
    expect(await response.text()).toBe(`monoatlas-playwright:${privatePlaywrightServer.token}`);
    await provide();
  }, { auto: true }],

  page: async ({ context, privatePlaywrightServer }, provide) => {
    const page = await context.newPage();
    const goto = page.goto.bind(page);
    page.goto = (url, options) => goto(new URL(url, privatePlaywrightServer.baseURL).toString(), options);
    try {
      await provide(page);
    } finally {
      await page.close();
    }
  },
});

export { expect, test };
export type { PlaywrightPage as Page };
