const pathPattern = "^(?!/)(?!.*(?:^|/)(?:\\.|\\.\\.)(?:/|$))(?!.*[\\\\:*?{}\\[\\]])[^/]+(?:/[^/]+)*";
export const repositoryPath = { type: "string", minLength: 1, pattern: pathPattern + "$" };
export const sourceFile = { type: "string", minLength: 1, pattern: pathPattern + "\\.[cm]?[jt]sx?$" };

export function sourceEntry(properties, required) {
  return {
    type: "object", additionalProperties: false,
    properties: { file: sourceFile, ...properties },
    required: ["file", ...required],
  };
}
