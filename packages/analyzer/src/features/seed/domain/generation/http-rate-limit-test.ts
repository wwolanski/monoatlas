import type { FastifyRuntimeOptions } from "#src/features/architecture/index.js";
/** Render an isolated traffic probe. Large configured budgets remain bounded in a seed test. */
export function rateLimitBehaviorTest(
  { max, timeWindowMs }: NonNullable<FastifyRuntimeOptions["rateLimit"]>,
  { setup, requestPath, errorCode }: { setup: string[]; requestPath: string; errorCode?: string | null },
): string[] {
  return [
    'test("enforces the declared request budget", async (context) => {',
    '  context.mock.timers.enable({ apis: ["Date"], now: 0 });',
    ...setup.map((line) => `  ${line}`),
    "  context.after(() => app.close());",
    `  const request = { method: "GET", url: ${JSON.stringify(requestPath)}, remoteAddress: "192.0.2.1" } as const;`,
    "  const first = await app.inject(request);",
    "  assert.equal(first.statusCode, 200);",
    `  assert.equal(String(first.headers["x-ratelimit-limit"]), ${JSON.stringify(String(max))});`,
    ...(max <= 1000 ? [
      `  for (let count = 1; count < ${max}; count++) {`,
      "    assert.equal((await app.inject(request)).statusCode, 200);",
      "  }",
      "  const limited = await app.inject(request);",
      "  assert.equal(limited.statusCode, 429);",
      ...(errorCode ? [`  assert.equal(limited.json().code, ${JSON.stringify(errorCode)});`] : []),
    ] : []),
    ...(timeWindowMs < 8_640_000_000_000_000 ? [
      `  context.mock.timers.setTime(${timeWindowMs + 1});`,
      "  const renewed = await app.inject(request);",
      "  assert.equal(renewed.statusCode, 200);",
      `  assert.equal(String(renewed.headers["x-ratelimit-remaining"]), ${JSON.stringify(String(max - 1))});`,
    ] : []),
    "});",
  ];
}

export const httpNewClientTestHelper = [
  "let testClient = 0;",
  "function injectAsNewClient(app: FastifyInstance, options: InjectOptions) {",
  "  testClient += 1;",
  "  const request = { ...options, remoteAddress: `198.51.100.${testClient}` };",
  "  return app.inject(request);",
  "}",
  "",
];

export const isolateHttpTestRequests = (source: string): string => source.replaceAll("app.inject({", "injectAsNewClient(app, {");

export function standaloneRateLimitBehaviorTest(rateLimit: FastifyRuntimeOptions["rateLimit"] | undefined): string {
  if (!rateLimit) return "";
  return rateLimitBehaviorTest(rateLimit, {
    setup: [
      "const app = buildApp({ environment });",
      'app.register(async (testRoutes) => { testRoutes.get("/__test/rate-limit", async () => ({ status: "ok" })); });',
    ],
    requestPath: "/__test/rate-limit",
  }).join("\n");
}
