export function normalizeSeedRuntime(value: unknown = "react-vite"): "react-vite" {
  if (value !== "react-vite") {
    throw new TypeError("MonoAtlas requires a React web application. The supported runtime is react-vite; export a React project design.");
  }
  return value;
}
