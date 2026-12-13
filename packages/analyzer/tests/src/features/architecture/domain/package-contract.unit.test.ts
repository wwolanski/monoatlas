import { describe, expect, it } from "vitest";

import { resolvePackageRoleSelection, resolvePackageRoles } from "#src/features/architecture/domain/package-contract.js";

const packageWithLayout = (layout: Parameters<typeof resolvePackageRoleSelection>[0]["policy"]["layout"], overrides = {}) => ({
  id: "contracts",
  root: "packages/contracts",
  policy: {
    enabled: true,
    layout,
    layers: { domain: "src/domain", application: "src/application", infrastructure: "src/infrastructure" },
    ...overrides,
  },
});

describe("package role resolution", () => {
  it("keeps auto layout unresolved until complete directory observations arrive", () => {
    const pkg = packageWithLayout("auto");

    expect(resolvePackageRoleSelection(pkg)).toMatchObject({
      status: "unknown",
      layout: "auto",
      roles: {},
      observedRoles: [],
    });
    expect(resolvePackageRoles(pkg)).toEqual({});
  });

  it("reports a resolved flat auto package when complete observations contain fewer than two roots", () => {
    const selection = resolvePackageRoleSelection(packageWithLayout("auto"), [
      "packages/contracts",
      "packages/contracts/src",
      "packages/contracts/src/domain",
    ]);

    expect(selection).toMatchObject({
      status: "resolved",
      roles: {},
      observedRoles: ["domain"],
      reason: expect.stringContaining("Fewer than two"),
    });
  });

  it("activates declared roles after complete observations establish a layered auto package", () => {
    const pkg = packageWithLayout("auto");
    const directories = [
      "packages/contracts/src/domain",
      "packages/contracts/src/application",
    ];

    expect(resolvePackageRoleSelection(pkg, directories)).toMatchObject({
      status: "resolved",
      roles: pkg.policy.layers,
      observedRoles: ["domain", "application"],
    });
    expect(resolvePackageRoles(pkg, directories)).toEqual(pkg.policy.layers);
  });

  it("keeps explicitly layered and flat declarations independent of filesystem observations", () => {
    expect(resolvePackageRoleSelection(packageWithLayout("layered"))).toMatchObject({
      status: "resolved",
      roles: packageWithLayout("layered").policy.layers,
    });
    expect(resolvePackageRoleSelection(packageWithLayout("flat"))).toMatchObject({
      status: "resolved",
      roles: {},
    });
    expect(resolvePackageRoleSelection(packageWithLayout("auto", { enabled: false }))).toMatchObject({
      status: "disabled",
      roles: {},
    });
  });
});
