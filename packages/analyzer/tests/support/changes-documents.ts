import { parse } from "yaml";

interface Manifest {
  name: string;
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  workspaces: string[];
  exports: Record<string, unknown>;
  files: string[];
  private?: boolean;
}

interface Project {
  extends: string;
  compilerOptions: { composite?: boolean; baseUrl?: string; paths: Record<string, string[]> };
  references: { path: string }[];
}

function fixtureObject(value: unknown): object {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Expected a mapping in the fixture document.");
  }
  return value;
}

export function readFixtureYaml<T extends object = Record<string, unknown>>(source: string): T {
  return fixtureObject(parse(source)) as T;
}

export function readManifest(source: string): Manifest {
  return fixtureObject(JSON.parse(source)) as Manifest;
}

export function readProject(source: string): Project {
  return fixtureObject(JSON.parse(source)) as Project;
}

export function readKnip(source: string): { workspaces: Record<string, unknown> } {
  return fixtureObject(JSON.parse(source)) as { workspaces: Record<string, unknown> };
}
