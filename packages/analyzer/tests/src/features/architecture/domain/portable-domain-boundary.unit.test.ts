import { describe, expect, it } from "vitest";

import type { PortableScope } from "#src/features/architecture/domain/portable-architecture.types.js";
import { evaluatePortableDomainBoundary } from "#src/features/architecture/domain/portable-domain-boundary.js";

const scope = {
  name: "orders",
  root: "packages/sdk/src/features/orders",
  layers: { domain: "packages/sdk/src/features/orders/domain", shared: "packages/sdk/src/shared" },
  portable: null,
  reference: null,
} satisfies PortableScope;

describe("portable domain boundaries", () => {
  it("blocks selected state and workflow libraries from declared domain and shared roots", () => {
    expect(evaluatePortableDomainBoundary({ ruleId: "BOUNDARY-014", scope,
      importerPath: "packages/sdk/src/features/orders/domain/order.ts", dependencySpecifier: "xstate", libraryPackages: ["xstate"] }))
      .toMatchObject({ permission: "forbidden" });
    expect(evaluatePortableDomainBoundary({ ruleId: "BOUNDARY-014", scope,
      importerPath: "packages/sdk/src/shared/format.ts", dependencySpecifier: "date-fns", libraryPackages: ["xstate"] }))
      .toMatchObject({ permission: "allowed" });
    expect(evaluatePortableDomainBoundary({ ruleId: "BOUNDARY-014", scope,
      importerPath: "packages/sdk/src/features/orders/application/use-order.ts", dependencySpecifier: "xstate", libraryPackages: ["xstate"] }))
      .toMatchObject({ permission: "out-of-scope" });
  });

  it("blocks imports resolving to the declared application store, independently of library imports", () => {
    expect(evaluatePortableDomainBoundary({ ruleId: "BOUNDARY-015", scope,
      importerPath: "packages/sdk/src/features/orders/domain/order.ts", dependencySpecifier: "zustand",
      dependencyPaths: ["packages/sdk/src/features/orders/application/store/index.ts"],
      storePaths: ["packages/sdk/src/features/orders/application/store"] }))
      .toMatchObject({ permission: "forbidden" });
    expect(evaluatePortableDomainBoundary({ ruleId: "BOUNDARY-015", scope,
      importerPath: "packages/sdk/src/features/orders/domain/order.ts", dependencySpecifier: "zustand" }))
      .toMatchObject({ permission: "allowed" });
  });
});
