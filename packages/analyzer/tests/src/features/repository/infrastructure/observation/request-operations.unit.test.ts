import ts from "typescript";
import { describe, expect, it } from "vitest";

import { requestOperations } from "#src/features/repository/infrastructure/observation/request-operations.js";

function calls(source: string) {
  const file = ts.createSourceFile("composition.ts", source, ts.ScriptTarget.Latest, true);
  const fn = file.statements.find(ts.isFunctionDeclaration);
  if (!fn) throw new Error("Expected a function declaration.");
  return requestOperations(fn).map((expression) => expression.getText(file));
}

describe("request-dependent composition operations", () => {
  it("recognizes sequential application work derived from request values", () => {
    expect(calls(`
      async function createAnnotation(input: Input) {
        await loadFont(input.font);
        const annotation = buildAnnotation(input);
        await repository.save(annotation);
        events.publish(annotation);
      }
    `)).toEqual(["loadFont", "repository.save", "events.publish"]);
  });

  it("recognizes request-controlled branches and statically derived values", () => {
    expect(calls(`
      async function submitOrder(order: Order) {
        const customer = order.customer;
        await repository.save(customer);
        if (order.requiresNotification) {
          await notifications.send(customer);
        }
      }
    `)).toEqual(["repository.save", "notifications.send"]);
  });

  it("ignores implementation selection, technical initialization and cleanup callbacks", () => {
    expect(calls(`
      function assemble(config: Config) {
        const repository = config.useMemory
          ? createMemoryRepository(config)
          : createSqlRepository(config);
        registerTracing();
        database.connect();
        return () => client.dispose();
      }
    `)).toEqual([]);
  });

  it("ignores nested callback bodies and local function declarations that shadow imports", () => {
    expect(calls(`
      async function execute(input: Input) {
        await load(input);
        function save(item: Input) { return item; }
        await save(input);
        items.forEach(item => save(item));
      }
    `)).toEqual(["load"]);
  });

  it("requires direct awaited, standalone or returned operation calls", () => {
    expect(calls(`
      function assemble(input: Input) {
        return createService(load(input), save(input));
      }
    `)).toEqual(["createService"]);
  });
});
