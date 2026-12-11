/** Relative specifiers used by the server source templates. */
export function serverModuleLayout(module) {
  const portsAndAdapters = typeof module === "boolean" ? module : module?.portsAndAdapters;
  const directional = portsAndAdapters && typeof module === "object" && module.portsAndAdaptersLayout === "directional";
  return {
    ports: portsAndAdapters ? `ports/${directional ? "out/" : ""}` : "",
    adapters: portsAndAdapters ? `adapters/${directional ? "out/" : ""}` : "",
    layerRoot: portsAndAdapters ? directional ? "../../.." : "../.." : "..",
  };
}
