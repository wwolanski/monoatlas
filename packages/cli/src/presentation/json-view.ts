import type { OutputOptions } from "#cli/output-options.types.js";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

export const outputBytes = 12 * 1024;
const defaultLimit = 12;

// Stop walking large reports as soon as even a lower bound exceeds the budget.
function smallJson(value: unknown, budget: number) {
  let length = 0;
  const exceeded = new Error("JSON preview exceeds the display budget");
  try {
    const json = JSON.stringify(value, (key, item: unknown) => {
      length += key.length + (typeof item === "string" ? item.length : 1);
      if (length > budget) throw exceeded;
      return item;
    });
    return json !== undefined && Buffer.byteLength(json) <= budget ? json : undefined;
  } catch (error) {
    // Deeply nested imported JSON may exceed the native serializer's stack.
    if (error !== exceeded && !(error instanceof RangeError)) throw error;
  }
}

function childPointer(parent: string, key: string | number) {
  return `${parent}/${String(key).replaceAll("~", "~0").replaceAll("/", "~1")}`;
}

function selectValue(source: unknown, pointer: string) {
  let current = source;
  for (const token of pointer.split("/").slice(1)) {
    const key = token.replaceAll("~1", "/").replaceAll("~0", "~");
    if (!isRecord(current) || !Object.hasOwn(current, key) ||
        current[key] === undefined || (Array.isArray(current) && !/^(0|[1-9]\d*)$/.test(key))) {
      throw Object.assign(new Error(`Unknown JSON pointer ${JSON.stringify(pointer.slice(0, 256))}. Inspect the parent field or use the root overview.`), { code: "UNKNOWN_JSON_POINTER" });
    }
    current = current[key];
  }
  return current;
}

function keysOf(value: unknown) {
  if (Array.isArray(value) || typeof value === "string") return undefined;
  if (isRecord(value)) return Object.keys(value).filter((key) => value[key] !== undefined);
}

function pointerLabel(pointer: string) {
  if (pointer.length <= 256) return { pointer };
  return { pointerPrefix: pointer.slice(0, 256), pointerLength: pointer.length };
}

function describe(pointer: string, value: unknown) {
  if (Array.isArray(value)) return { ...pointerLabel(pointer), type: "array", count: value.length };
  if (value && typeof value === "object") return { ...pointerLabel(pointer), type: "object", count: keysOf(value)?.length };
  if (typeof value === "string" && value.length > 180) return { ...pointerLabel(pointer), type: "string", length: value.length };
  return { ...pointerLabel(pointer), value };
}

function pageOf(source: unknown, options: OutputOptions) {
  const { select = "", offset = 0, limit = defaultLimit } = options;
  const selected = selectValue(source, select);
  const keys = keysOf(selected);
  const array = Array.isArray(selected);
  const string = typeof selected === "string";
  const total = keys?.length ?? ((array || string) ? selected.length : 1);
  let end = Math.min(total, offset + limit);
  let value = selected;
  const omittedKeys = [];
  if (isRecord(selected) && (array || keys)) {
    const page: unknown[] | Record<string, unknown> = array ? [] : { __proto__: null };
    value = page;
    for (let index = offset; index < end; index += 1) {
      const key = keys ? keys[index] : index;
      if (typeof key === "string" && Buffer.byteLength(JSON.stringify(key)) > 2048) {
        // The property name alone can exceed the terminal budget.
        omittedKeys.push({ index, length: key.length, prefix: key.slice(0, 32) });
        end = index + 1;
        break;
      }
      const item = selected[key];
      const preview = smallJson(item, 4096) === undefined ? describe(childPointer(select, key), item) : item;
      if (Array.isArray(page)) page.push(preview);
      else page[key] = preview;
      // Return fewer entries if a group of individually small rows exceeds one page.
      if (smallJson(value, outputBytes - 2400) === undefined && index > offset) {
        if (Array.isArray(page)) page.pop();
        else delete page[key];
        end = index;
      }
    }
  } else if (string) {
    // Ordinary scalar lookups return the whole string. Long strings support character offsets.
    if (offset === 0 && options.limit === undefined && smallJson(selected, 4096) !== undefined) end = total;
    value = selected.slice(offset, end);
  } else if (offset > 0) value = null;
  return { apiVersion: "monoatlas.output-page/v1", ...pointerLabel(select), offset, total,
    ...(omittedKeys.length ? { omittedKeys, hint: "Long property names are abbreviated here. Use the original document for the complete names." } : {}),
    nextOffset: end < total ? end : null, value };
}

export function jsonView(source: unknown, options: OutputOptions, command: string, overviewFor?: (source: unknown) => unknown): string {
  if (options.full) return JSON.stringify(source);
  if (options.select !== undefined || options.offset !== undefined || options.limit !== undefined) {
    return JSON.stringify(pageOf(source, options));
  }
  const complete = smallJson(source, outputBytes);
  if (complete !== undefined) return complete;
  const keys = keysOf(source);
  const total = keys?.length ?? (typeof source === "string" || Array.isArray(source) ? source.length : 0);
  const fields = [];
  if (isRecord(source) && (Array.isArray(source) || keys)) {
    for (let index = 0; index < Math.min(total, 50); index += 1) {
      const key = keys ? keys[index] : index;
      const field = describe(childPointer("", key), source[key]);
      if (smallJson([...fields, field], 5600) === undefined) break;
      fields.push(field);
    }
  }
  const overview = overviewFor?.(source);
  return JSON.stringify({ apiVersion: "monoatlas.output-overview/v1", command,
    ...(isRecord(source) && typeof source.apiVersion === "string" ? { sourceVersion: source.apiVersion.slice(0, 160) } : {}),
    ...(command === "options" && isRecord(source) && source.ownerChoices ? { ownerChoices: source.ownerChoices } : {}),
    ...(overview && smallJson(overview, 5600) !== undefined ? { overview } : {}),
    fields, totalFields: total,
    hint: command === "report"
      ? "Select a listed pointer with --select. Page collections with --offset and --limit."
      : "Select a listed pointer on a read-only command with --select. For commands that write, capture --output FILE on the original run and browse it with matlas report FILE.",
  });
}
