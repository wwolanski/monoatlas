// A CLI presenter can inspect the object before serializing a potentially large report.
export function writeJson(write: ((message: string) => void) & { json?(value: unknown, indent?: number): void }, value: unknown, indent?: number): void {
  if (write.json) write.json(value, indent);
  else write(JSON.stringify(value, null, indent));
}
