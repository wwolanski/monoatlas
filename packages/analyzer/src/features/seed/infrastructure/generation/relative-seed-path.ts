/** Resolve a file-to-file specifier for normalized repository paths in Node and in the browser. */
export function relativeSeedPath(fromFile: string, toFile: string): string {
  const from = fromFile.split("/").slice(0, -1);
  const to = toFile.split("/");
  let common = 0;
  while (common < from.length && common < to.length && from[common] === to[common]) common += 1;
  const result = [...from.slice(common).map(() => ".."), ...to.slice(common)].join("/");
  return result.startsWith(".") ? result : "./" + result;
}
