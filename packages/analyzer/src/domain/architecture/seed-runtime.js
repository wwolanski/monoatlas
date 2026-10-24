export function normalizeSeedRuntime(value = "react-vite") {
  if (value !== "react-vite") {
    throw new TypeError("RepoAtlas requires a React web application. The supported runtime is react-vite; export a React project design.");
  }
  return value;
}
