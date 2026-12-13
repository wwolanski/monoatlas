import fs from "node:fs";

export function directoryExists(absolute: string): boolean {
  try {
    return fs.statSync(absolute).isDirectory();
  } catch (error) {
    if (!(error instanceof Error && "code" in error) || error.code !== "ENOENT") throw error;
    return false;
  }
}
