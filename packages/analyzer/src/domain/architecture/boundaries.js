export function profileBoundaryElements(source) {
  return [
    ["shared-domain", "shared/domain"], ["shared-ui", "shared/ui"],
    ["shared-transport", "shared/http"], ["shared-pure", "shared/lib"],
  ].map(([type, suffix]) => ({ type, pattern: `${source}/${suffix}`, partialMatch: false }));
}
