import path from "node:path";
import { fileURLToPath } from "node:url";

const testsDirectory = fileURLToPath(new URL("..", import.meta.url));

export function fixturePath(...segments: string[]): string {
  return path.join(testsDirectory, "fixtures", ...segments);
}
