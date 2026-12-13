import type { RuntimeContribution } from "#src/features/seed/infrastructure/generation/generation-model.js";
const json = (value: unknown) => JSON.stringify(value, null, 2);

function pathSegments(value: string) {
  const segments = [];
  for (const segment of String(value).replaceAll("\\", "/").split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (segments.length && segments.at(-1) !== "..") segments.pop();
      else segments.push(segment);
    } else segments.push(segment);
  }
  return segments;
}

function relativePosixPath(from: string, to: string) {
  const source = pathSegments(from);
  const target = pathSegments(to);
  let shared = 0;
  while (shared < source.length && shared < target.length && source[shared] === target[shared]) shared += 1;
  return [...source.slice(shared).map(() => ".."), ...target.slice(shared)].join("/") || ".";
}

/** Vite serves the generated app and its local, deterministic demo API. */
export function createQuerySeedTooling(
  testRoot: string, features: readonly { owner: string }[], exampleSet: string | null | undefined,
  applicationRoot = ".", applicationId = "client",
): NonNullable<RuntimeContribution["tooling"]> {
  if (features.length === 0) return { files: {}, fileMetadata: {}, viteImport: "", vitePlugin: "", readme: "" };
  if (!exampleSet) throw new TypeError("TanStack Query tooling needs the selected example set identity.");
  const demoApiPath = "scripts/_orders-demo-api.example.js";
  const initialOrders = Object.fromEntries(features.map(({ owner }) => [owner, [
    { id: `${owner}-1001`, item: "Workshop materials", status: "pending" },
    { id: `${owner}-1002`, item: "Travel kit", status: "pending" },
  ]]));
  const demoApi = `const initialOrders = ${json(initialOrders)};

function send(response, status, body) {
  response.statusCode = status;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.end(JSON.stringify(body));
}

export function ordersDemoApi() {
  const ordersByFeature = new Map(Object.entries(initialOrders).map(([feature, orders]) => [feature, orders.map((order) => ({ ...order }))]));
  return {
    name: "monoatlas-demo-orders-api",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = new URL(request.url ?? "/", "http://127.0.0.1");
        const parts = url.pathname.split("/");
        if (parts[1] !== "demo-api" || parts[3] !== "orders" || parts.length > 5) return next();
        const feature = parts[2];
        const orderId = parts.length === 5 ? decodeURIComponent(parts[4]) : null;
        const orders = ordersByFeature.get(feature);
        if (!orders) return send(response, 404, { message: "Unknown demo feature." });

        if (request.method === "GET" && orderId === null) {
          const reply = () => send(response, 200, orders.map((order) => ({ ...order })));
          const delay = Number(url.searchParams.get("delay"));
          if (Number.isFinite(delay) && delay > 0) setTimeout(reply, Math.min(delay, 1000));
          else reply();
          return;
        }

        if (request.method !== "PATCH" || orderId === null) return send(response, 405, { message: "Method not allowed." });
        let body = "";
        request.setEncoding("utf8");
        request.on("data", (chunk) => { body += chunk; });
        request.on("end", () => {
          let change;
          try { change = JSON.parse(body); }
          catch { return send(response, 400, { message: "Request body must be valid JSON." }); }
          if (!change || !["pending", "ready"].includes(change.status)) return send(response, 400, { message: "Choose a supported order status." });
          const order = orders.find((item) => item.id === orderId);
          if (!order) return send(response, 404, { message: "Order not found." });
          order.status = change.status;
          return send(response, 200, { ...order });
        });
      });
    },
  };
}
`;
  const tests = Object.fromEntries(features.map(({ owner }) => [`${testRoot}/_${owner}-orders.example.e2e.test.ts`, `/*
 * @scenario-id seed-${applicationId}-${owner}-query-orders
 * @targets application:${applicationId}
 * @scenario The selected query example loads and changes an order through the demo API.
 * @flow Browser journey → query-backed feature → local demo API.
 * @expect The page loads orders, updates status, and reports API failure without stale invalidation.
 */
import { expect, test } from "@playwright/test";

interface DemoOrder {
  readonly id: string;
  readonly item: string;
  status: "pending" | "ready";
}

function requestedStatus(body: string | null): DemoOrder["status"] {
  const value: unknown = JSON.parse(body ?? "{}");
  if (typeof value !== "object" || value === null || !("status" in value)) throw new Error("The mutation request has no status.");
  const status = value.status;
  if (status !== "pending" && status !== "ready") throw new Error("The mutation request has an unsupported status.");
  return status;
}

test("loads the local orders API, changes status and awaits list invalidation", async ({ page }) => {
  const orders: DemoOrder[] = [
    { id: "${owner}-1001", item: "Workshop materials", status: "pending" },
    { id: "${owner}-1002", item: "Travel kit", status: "pending" },
  ];
  await page.route("**/demo-api/${owner}/orders**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "GET" && url.pathname.endsWith("/orders")) {
      await new Promise((resolve) => setTimeout(resolve, 180));
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(orders) });
      return;
    }
    if (request.method() === "PATCH") {
      const orderId = decodeURIComponent(url.pathname.split("/").at(-1) ?? "");
      const order = orders.find((item) => item.id === orderId);
      if (!order) {
        await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ message: "Order not found." }) });
        return;
      }
      order.status = requestedStatus(request.postData());
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(order) });
      return;
    }
    await route.continue();
  });
  await page.goto("/");
  const panel = page.getByRole("region", { name: ${JSON.stringify(`${owner} orders`)} });
  await expect(panel.getByText("Loading orders...")).toBeVisible();
  const row = panel.getByRole("listitem").filter({ hasText: "Workshop materials" });
  await expect(row).toBeVisible();

  await row.getByRole("button", { name: "Mark ready" }).click();
  await expect(row.getByText("Ready")).toBeVisible();
  await expect(panel.getByRole("status")).toHaveText("Order status saved.");
  await expect(row.getByRole("button", { name: "Reopen" })).toBeVisible();
});

test("keeps existing data and skips invalidation when a status update fails", async ({ page }) => {
  let listRequests = 0;
  await page.route("**/demo-api/${owner}/orders", async (route) => {
    listRequests += 1;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([
      { id: "${owner}-1001", item: "Workshop materials", status: "pending" },
      { id: "${owner}-1002", item: "Travel kit", status: "pending" },
    ]) });
  });
  await page.goto("/");
  const panel = page.getByRole("region", { name: ${JSON.stringify(`${owner} orders`)} });
  const row = panel.getByRole("listitem").filter({ hasText: "Workshop materials" });
  await expect(row).toBeVisible();
  const listRequestsBeforeMutation = listRequests;
  await page.route("**/demo-api/${owner}/orders/*", async (route) => {
    if (route.request().method() === "PATCH") {
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Try again." }) });
      return;
    }
    await route.continue();
  });

  await row.getByRole("button", { name: "Mark ready" }).click();
  await expect(panel.getByRole("alert")).toHaveText("Request failed with status 503.");
  await expect(row.getByText("Pending")).toBeVisible();
  await expect(panel.getByRole("status")).toHaveCount(0);
  await expect.poll(() => listRequests).toBe(listRequestsBeforeMutation);
});

test("shows an error with a retry action and recovers from the local API", async ({ page }) => {
  let retryRequested = false;
  await page.route("**/demo-api/${owner}/orders", async (route) => {
    if (!retryRequested) {
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Temporarily unavailable." }) });
      return;
    }
    await route.continue();
  });
  await page.goto("/");
  const panel = page.getByRole("region", { name: ${JSON.stringify(`${owner} orders`)} });
  await expect(panel.getByRole("alert")).toHaveText("Request failed with status 503.Retry");
  retryRequested = true;
  await panel.getByRole("button", { name: "Retry" }).click();
  await expect(panel.getByRole("listitem")).toHaveCount(2);
});

test("shows the empty state when the API returns no orders", async ({ page }) => {
  await page.route("**/demo-api/${owner}/orders", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: "[]",
  }));
  await page.goto("/");
  const panel = page.getByRole("region", { name: ${JSON.stringify(`${owner} orders`)} });
  await expect(panel.getByText("No orders yet.")).toBeVisible();
});
` ]));
  const files = { [demoApiPath]: demoApi, ...tests };
  const relativeDemoApiPath = relativePosixPath(applicationRoot, demoApiPath);
  const viteDemoApiImport = relativeDemoApiPath.startsWith(".") ? relativeDemoApiPath : `./${relativeDemoApiPath}`;
  const provenance = features.map(({ owner }) => ({ kind: "example", id: exampleSet, owner, scope: "feature", source: "catalog" } as const));
  const fileMetadata = Object.fromEntries(Object.keys(files).map((name) => [name, {
    contentKind: "example" as const, required: false, presence: "optional" as const, exampleSet,
    reason: { code: "selected-example", message: `Explicitly selected the "${exampleSet}" example set.` },
    provenance,
  }]));
  return {
    files, fileMetadata,
    viteImport: `import { ordersDemoApi } from ${JSON.stringify(viteDemoApiImport)};\n`,
    vitePlugin: "plugins: [ordersDemoApi()],\n",
        readme: `\n## TanStack Query orders example\n\nFeatures with the selected Orders example include an editable orders list, status updates,\nloading, empty and error states, and retry behavior. The Vite development server supplies\na local in-memory demo API at /demo-api/<feature>/orders; it makes no remote requests.\nThe demo API runs only in Vite's development server. Configure a real API before using\nthe production build or preview server.\nThe feature cache adapter owns query definitions and invalidation, composition owns React\nbindings, and the presentation component receives data and actions through props.\n`,
  };
}
