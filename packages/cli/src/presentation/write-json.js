// A CLI presenter can inspect the object before serializing a potentially large report.
export function writeJson(write, value, indent) {
  if (write.json) write.json(value, indent);
  else write(JSON.stringify(value, null, indent));
}
