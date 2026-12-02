/** Relative specifiers used by the server source templates. */
export function serverModuleLayout(portsAndAdapters) {
  return {
    ports: portsAndAdapters ? "ports/" : "",
    adapters: portsAndAdapters ? "adapters/" : "",
    layerRoot: portsAndAdapters ? "../.." : "..",
  };
}
