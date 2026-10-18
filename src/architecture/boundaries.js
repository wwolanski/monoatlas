// Additional policies for repositories selecting the explicit profile.
export function profileBoundaryElements(source) {
  return [
    ["shared-domain", "shared/domain"], ["shared-ui", "shared/ui"],
    ["shared-transport", "shared/http"], ["shared-pure", "shared/lib"],
  ].map(([type, suffix]) => ({ type, pattern: `${source}/${suffix}`, partialMatch: false }));
}

export function profileBoundaryPolicies(message) {
  const disallow = (from, to) => ({
    from: { element: { type: from } },
    disallow: { to: { element: { type: to } } }, message,
  });
  return [
    disallow(["feature-domain", "feature-application", "feature-infrastructure", "feature-ui", "feature-composition", "feature-module"], "app-composition"),
    disallow(["feature-domain", "feature-application", "shared-domain", "shared-pure"], ["shared-ui", "shared-transport"]),
    disallow(["feature-ui", "shared-ui"], "shared-transport"),
    disallow(["shared-domain", "shared-pure", "shared-ui", "shared-transport"], ["app-composition", "feature-module", "feature-domain", "feature-application", "feature-infrastructure", "feature-ui", "feature-composition"]),
  ];
}
