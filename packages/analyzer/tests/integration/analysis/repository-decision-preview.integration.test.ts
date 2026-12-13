/*
 * @scenario-id monoatlas-analyzer-analysis-repository-decision-preview
 * @targets package:analyzer
 * @scenario updates only the selected React application in a multi-application repository
 * @flow Read a configured repository → run analyzer stages → inspect diagnostics and execution evidence.
 * @expect The analyzer reports the verified result: updates only the selected React application in a multi-application repository
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { previewRepositoryDecision } from "@monoatlas/analyzer";

import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Expected an architecture record.");
  }
  return value as Record<string, unknown>;
}

function feature(value: unknown, id: string): unknown {
  const features = record(record(value).features);
  if (!Object.hasOwn(features, id)) throw new Error(`Missing feature ${id}.`);
  return features[id];
}

function featureDecision(value: unknown, id: string, decision: string): unknown {
  const decisions = record(record(feature(value, id)).decisions);
  if (!Object.hasOwn(decisions, decision)) throw new Error(`Missing decision ${decision} for ${id}.`);
  return decisions[decision];
}

describe("canonical repository decision preview", () => {
  it("updates only the selected React application in a multi-application repository", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-owner-preview-"));
    roots.push(root);
    fs.mkdirSync(path.join(root, ".monoatlas"));
    fs.mkdirSync(path.join(root, "apps/admin/src/features/orders"), { recursive: true });
    const config = explicitFixtureConfig({
      applications: { client: { root: "apps/client" }, admin: { root: "apps/admin" } },
      architecture: { features: { orders: { decisions: { "ui-model": "directory" } } } },
    }, { featureNames: ["orders", "billing"] });
    const configPath = path.join(root, ".monoatlas/config.yaml");
    fs.writeFileSync(configPath, JSON.stringify(config));
    const before = fs.readFileSync(configPath, "utf8");
    const originalClient = structuredClone(config.applications.client);
    const originalAdmin = structuredClone(config.applications.admin);

    const preview = previewRepositoryDecision({ root, target: "apps/admin/src/features/orders",
      decision: "ui-model", value: "colocated" });

    expect(preview).toMatchObject({ apiVersion: "monoatlas.decision-preview/v1", status: "ready",
      repositoryOwner: { kind: "business-unit", applicationId: "admin", unitId: "orders", workspaceId: "admin" },
      repositoryScope: { kind: "business-unit", applicationId: "admin", unitId: "orders" },
      candidate: { catalogVersion: 1 } });
    const candidate = preview.candidate;
    if (!candidate) throw new Error("Expected a ready decision preview candidate.");
    const candidateAdmin = candidate.applications.admin;
    expect(featureDecision(candidateAdmin.architecture, "orders", "ui-model")).toBe("colocated");
    expect(feature(candidateAdmin.architecture, "billing")).toEqual(feature(originalAdmin.architecture, "billing"));
    expect(candidate.applications.client).toEqual(originalClient);
    expect(candidateAdmin.rules).toEqual(originalAdmin.rules);
    expect(candidateAdmin.testing).toEqual(originalAdmin.testing);
    expect(candidateAdmin.units).toEqual(originalAdmin.units);
    expect(fs.readFileSync(configPath, "utf8")).toBe(before);
    expect(fs.readdirSync(path.join(root, ".monoatlas")).sort()).toEqual(["config.yaml"]);
  });
});
