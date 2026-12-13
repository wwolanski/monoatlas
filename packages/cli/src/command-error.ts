export function commandError(error: unknown, fallbackCode: string): { code: string; message: string } {
  const code = error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : fallbackCode;
  const message = error instanceof Error ? error.message : String(error);
  return { code, message };
}
