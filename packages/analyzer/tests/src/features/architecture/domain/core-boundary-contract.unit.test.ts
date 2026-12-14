import { describe, expect, it } from "vitest";

import {
  classifyCoreDependency,
  corePresentationDependencyPatterns,
  legacyPresentationDependencyPatterns,
  domainInfrastructureDependencyPatterns,
  evaluateCorePolicyEffect,
  evaluatePackageCoreBoundary,
  getCorePolicyEffectTargetRootIds,
  packageCoreBoundaryRuleIds,
} from "#src/features/architecture/domain/core-boundary-contract.js";
import { resolvePolicyEffectMetadata } from "#src/features/architecture/domain/policy-effect-metadata.js";
import { createReferenceArchitecture, architectureDecisionCatalog } from "@monoatlas/analyzer/architecture";

const reference = createReferenceArchitecture({ featureName: "orders" });
const effects = resolvePolicyEffectMetadata(architectureDecisionCatalog, [reference]).effects;
const effect = (definitionId: string) => effects.find((entry) => entry.definitionId === definitionId)!;
const featureNode = (role: string) => reference.nodes.find((node) => node.owner === "orders" && node.role === role)!;

describe("fixed core boundary contract", () => {
  it("preserves the complete pre-M1 presentation patterns without a profile", () => {
    expect(legacyPresentationDependencyPatterns).toEqual([
      "react", "react/**", "react-dom", "react-dom/**", "@radix-ui/**",
      "@xstate/react", "lucide-react", "react-resizable-panels",
    ]);
    expect(corePresentationDependencyPatterns).toContain("@xstate/react/**");
    expect(corePresentationDependencyPatterns).toContain("lucide-react/**");
  });

  it("exposes stable responsibility roots for application and pure shared contracts", () => {
    expect(getCorePolicyEffectTargetRootIds("application-presentation-boundary")).toEqual(["feature.application"]);
    expect(getCorePolicyEffectTargetRootIds("application-transport-boundary")).toEqual(["feature.application"]);
    expect(getCorePolicyEffectTargetRootIds("application-direct-io")).toEqual(["feature.application"]);
    expect(getCorePolicyEffectTargetRootIds("core-domain-direct-io")).toEqual(["feature.domain"]);
    expect(getCorePolicyEffectTargetRootIds("core-shared-direct-io")).toEqual([
      "repository.shared-domain-dir", "repository.shared-lib",
    ]);
    expect(getCorePolicyEffectTargetRootIds("unrelated-effect")).toEqual([]);
  });

  it("classifies shared presentation and transport package roots without absorbing Query integrations", () => {
    expect(classifyCoreDependency("react/jsx-runtime")).toBe("presentation");
    expect(classifyCoreDependency("@radix-ui/themes")).toBe("presentation");
    expect(classifyCoreDependency("@xstate/react")).toBe("presentation");
    expect(classifyCoreDependency("react-resizable-panels")).toBe("presentation");
    expect(classifyCoreDependency("@supabase/supabase-js/client")).toBe("transport");
    expect(classifyCoreDependency("@supabase/custom-adapter")).toBe("transport");
    expect(classifyCoreDependency("axios/lib/adapter")).toBe("transport");
    for (const dependency of [
      "fastify", "@fastify/cors", "express", "koa", "pg", "mysql2/promise", "better-sqlite3",
      "@prisma/client/runtime", "prisma", "typeorm", "sequelize", "mongoose", "mongodb",
      "drizzle-orm/pg-core", "knex", "redis", "ioredis", "node:fs/promises", "fs/promises",
      "node:http", "http", "node:https", "node:net", "node:tls", "node:dgram", "node:dns",
      "node:sqlite", "node:child_process",
    ]) expect(classifyCoreDependency(dependency)).toBe("transport");
    expect(classifyCoreDependency("@tanstack/react-query")).toBeNull();
    expect(classifyCoreDependency("not-a-package/")).toBeNull();
    expect(corePresentationDependencyPatterns).toEqual(expect.arrayContaining([
      "react", "react/**", "react-dom", "react-dom/**", "@radix-ui/**",
      "@xstate/react", "@xstate/react/**", "lucide-react", "react-resizable-panels",
    ]));
    expect(domainInfrastructureDependencyPatterns).toEqual(expect.arrayContaining([
      "axios", "axios/**", "@supabase/**", "idb/**", "@tanstack/*query*", "@tanstack/*query*/**",
      "fastify/**", "@fastify/**", "express/**", "koa/**", "pg/**", "mysql2/**", "@prisma/client/**",
      "node:fs/**", "node:http/**", "node:sqlite/**",
    ]));
  });

  it("activates import boundaries from resolved roles, including application submodules, and separates uncertainty", () => {
    const appEffect = effect("application-presentation-boundary");
    const app = { ...featureNode("application"), module: "client-state" };
    expect(evaluateCorePolicyEffect(appEffect, { reference, node: app }).permission).toBe("conditional");
    expect(evaluateCorePolicyEffect(appEffect, { reference, node: app,
      facts: { dependencyPackage: "react" } }).permission).toBe("forbidden");
    expect(evaluateCorePolicyEffect(appEffect, { reference, node: app,
      facts: { dependencyPackage: "axios" } }).permission).toBe("allowed");
    expect(evaluateCorePolicyEffect(appEffect, { reference, node: app,
      facts: { dependencyPackage: "@tanstack/react-query" } }).permission).toBe("conditional");
    expect(evaluateCorePolicyEffect(appEffect, { reference, node: app,
      facts: { dependencyPackage: null } }).permission).toBe("unknown");

    const transport = effect("application-transport-boundary");
    expect(evaluateCorePolicyEffect(transport, { reference, node: app,
      facts: { dependencyPackage: "@supabase/supabase-js/client" } }).permission).toBe("forbidden");
    expect(evaluateCorePolicyEffect(transport, { reference, node: app,
      facts: { dependencyPackage: "react-dom" } }).permission).toBe("allowed");
    expect(evaluateCorePolicyEffect(transport, { reference, node: { ...app, owner: "repository" },
      facts: { dependencyPackage: "axios" } }).permission).toBe("out-of-scope");

    const appRoot = reference.nodes.find(({ nodeId }) => nodeId === "feature.application");
    const stateChild = { ...appRoot!, path: `${appRoot!.path}/state/store/factory.ts`, role: "state", module: "client-state" };
    expect(evaluateCorePolicyEffect(appEffect, { reference, node: stateChild,
      facts: { dependencyPackage: "react" } }).permission).toBe("forbidden");
    const renamed = createReferenceArchitecture({ featureName: "orders", paths: { source: "client" } });
    const renamedRoot = renamed.nodes.find(({ nodeId }) => nodeId === "feature.application");
    expect(evaluateCorePolicyEffect(effectFor(renamed, "application-presentation-boundary"), {
      reference: renamed,
      node: { ...renamedRoot!, path: `${renamedRoot!.path}/use-cases/Action.ts`, role: "application", module: "application" },
      facts: { dependencyPackage: "react" },
    }).permission).toBe("forbidden");
  });

  it("limits direct I/O to feature domain/application and stable pure shared targets", () => {
    const directIo = { directIo: true, api: "fetch", kind: "network" };
    const domain = effect("core-domain-direct-io");
    expect(evaluateCorePolicyEffect(domain, { reference, node: featureNode("domain"), facts: directIo }).permission).toBe("forbidden");
    expect(evaluateCorePolicyEffect(domain, { reference, node: featureNode("domain"), facts: { directIo: false } }).permission).toBe("allowed");
    expect(evaluateCorePolicyEffect(domain, { reference, node: featureNode("domain") }).permission).toBe("conditional");

    const shared = effect("core-shared-direct-io");
    const sharedDomain = reference.nodes.find(({ nodeId }) => nodeId === "repository.shared-domain-dir");
    const sharedPure = reference.nodes.find(({ nodeId }) => nodeId === "repository.shared-lib");
    const sharedUi = reference.nodes.find(({ nodeId }) => nodeId === "repository.shared-ui");
    expect(evaluateCorePolicyEffect(shared, { reference, node: sharedDomain, facts: directIo }).permission).toBe("forbidden");
    expect(evaluateCorePolicyEffect(shared, { reference, node: sharedPure, facts: directIo }).permission).toBe("forbidden");
    const sharedDomainFile = reference.nodes.find(({ nodeId }) => nodeId === "repository.shared-domain");
    expect(evaluateCorePolicyEffect(shared, { reference, node: sharedDomainFile, facts: directIo }).permission).toBe("forbidden");
    expect(evaluateCorePolicyEffect(shared, { reference, node: sharedUi, facts: directIo }).permission).toBe("out-of-scope");
    expect(evaluateCorePolicyEffect(shared, { reference, node: { ...sharedPure!, path: "src/shared/ui/Custom.ts" }, facts: directIo }).permission)
      .toBe("out-of-scope");

    const appIo = effect("application-direct-io");
    const applicationSubmodule = { ...featureNode("application"), module: "workflow-state" };
    expect(evaluateCorePolicyEffect(appIo, { reference, node: applicationSubmodule, facts: directIo }).permission).toBe("forbidden");
    expect(evaluateCorePolicyEffect(appIo, { reference, node: featureNode("ui"), facts: directIo }).permission).toBe("out-of-scope");
  });

  it("applies process environment boundaries to package domain and application roles", () => {
    const domain = { role: "domain", layout: "layered", owner: "package-x", path: "src/domain", packagePath: "src" };
    const application = { ...domain, role: "application", path: "src/application" };
    expect(packageCoreBoundaryRuleIds("domain")).toContain("BOUNDARY-049");
    expect(packageCoreBoundaryRuleIds("application")).toContain("BOUNDARY-050");
    expect(evaluatePackageCoreBoundary("BOUNDARY-049", domain).permission).toBe("conditional");
    expect(evaluatePackageCoreBoundary("BOUNDARY-049", domain, { processEnvironment: true }).permission).toBe("forbidden");
    expect(evaluatePackageCoreBoundary("BOUNDARY-049", domain, { processEnvironment: false }).permission).toBe("allowed");
    expect(evaluatePackageCoreBoundary("BOUNDARY-050", application, { processEnvironment: true }).permission).toBe("forbidden");
    expect(evaluatePackageCoreBoundary("BOUNDARY-049", application, { processEnvironment: true }).permission).toBe("out-of-scope");
  });

  it("applies core boundaries inside a feature-layered package", () => {
    const pkg = { owner: "@example/shop", packagePath: "packages/shop", layout: "feature-layered" };
    const feature = "packages/shop/src/features/orders";
    const domain = { ...pkg, path: feature + "/domain", role: "domain" };
    const application = { ...pkg, path: feature + "/application", role: "application" };
    expect(evaluatePackageCoreBoundary("BOUNDARY-011", domain,
      { dependencySpecifier: "react/jsx-runtime" }).permission).toBe("forbidden");
    expect(evaluatePackageCoreBoundary("BOUNDARY-011", domain,
      { dependencySpecifier: "decimal.js" }).permission).toBe("allowed");
    expect(evaluatePackageCoreBoundary("BOUNDARY-038", application,
      { directIo: true, api: "fetch", kind: "network" }).permission).toBe("forbidden");
    expect(evaluatePackageCoreBoundary("BOUNDARY-038", domain,
      { directIo: true, api: "fetch", kind: "network" }).permission).toBe("out-of-scope");
  });

  it("uses the shared core requirements for resolved package roles and keeps legacy patterns exact", () => {
    const domain = {
      owner: "@example/domain",
      packagePath: "packages/domain",
      path: "packages/domain/src/domain",
      role: "domain",
      layout: "layered",
    };
    const application = { ...domain, role: "application", path: "packages/domain/src/application" };
    expect(packageCoreBoundaryRuleIds("domain")).toEqual(["BOUNDARY-011", "BOUNDARY-012", "BOUNDARY-037", "BOUNDARY-049"]);
    expect(packageCoreBoundaryRuleIds("application")).toEqual(["BOUNDARY-035", "BOUNDARY-036", "BOUNDARY-038", "BOUNDARY-050"]);
    expect(packageCoreBoundaryRuleIds("infrastructure")).toEqual([]);

    expect(evaluatePackageCoreBoundary("BOUNDARY-011", domain,
      { dependencySpecifier: "react/jsx-runtime" }).permission).toBe("forbidden");
    expect(evaluatePackageCoreBoundary("BOUNDARY-011", domain,
      { dependencySpecifier: "@xstate/react" }).permission).toBe("forbidden");
    expect(evaluatePackageCoreBoundary("BOUNDARY-011", domain,
      { dependencySpecifier: "@xstate/react/subpath" }).permission).toBe("allowed");
    expect(evaluatePackageCoreBoundary("BOUNDARY-012", domain,
      { dependencySpecifier: "@tanstack/react-query" }).permission).toBe("forbidden");
    expect(evaluatePackageCoreBoundary("BOUNDARY-012", domain,
      { dependencySpecifier: "@tanstack/react-query/subpath" }).permission).toBe("forbidden");
    expect(evaluatePackageCoreBoundary("BOUNDARY-035", application,
      { dependencyPackage: "react-dom/client" }).permission).toBe("forbidden");
    expect(evaluatePackageCoreBoundary("BOUNDARY-036", application,
      { dependencyPackage: "idb/with-async-ittr" }).permission).toBe("forbidden");
    expect(evaluatePackageCoreBoundary("BOUNDARY-037", domain,
      { directIo: true, api: "fetch", kind: "network" }).permission).toBe("forbidden");
    expect(evaluatePackageCoreBoundary("BOUNDARY-038", application,
      { directIo: true, api: "localStorage.getItem", kind: "storage" }).permission).toBe("forbidden");
    expect(evaluatePackageCoreBoundary("BOUNDARY-037", { ...domain, role: "infrastructure" },
      { directIo: true, api: "fetch", kind: "network" }).permission).toBe("out-of-scope");
    expect(evaluatePackageCoreBoundary("BOUNDARY-037", { ...domain, layout: "flat" },
      { directIo: true, api: "fetch", kind: "network" }).permission).toBe("out-of-scope");
    expect(evaluatePackageCoreBoundary("BOUNDARY-037", { ...domain, path: "client/domain/value.ts" },
      { directIo: true, api: "fetch", kind: "network" }).permission).toBe("out-of-scope");
  });
});

function effectFor(architectureReference: typeof reference, definitionId: string) {
  return resolvePolicyEffectMetadata(architectureDecisionCatalog, [architectureReference]).effects.find((entry) => entry.definitionId === definitionId)!;
}
