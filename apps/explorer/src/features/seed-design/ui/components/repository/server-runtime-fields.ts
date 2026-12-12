export const identifierPattern = "[A-Za-z0-9][A-Za-z0-9._\\-]*";
export const exportPattern = "[A-Za-z_$][A-Za-z0-9_$]*";

export function fieldText(fields: FormData, name: string): string {
  const value = fields.get(name);
  return typeof value === "string" ? value.trim() : "";
}

export function workspaceFile(root: string, file: string): string {
  return root === "." ? file : `${root}/${file}`;
}

export function availableName(base: string, names: readonly string[]): string {
  let name = base;
  for (let index = 2; names.includes(name); index++) name = base + "-" + index;
  return name;
}
