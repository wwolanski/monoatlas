import { createReferenceArchitecture } from "#src/architecture/reference.js";

const elements = typeof document === "undefined"
  ? null
  : {
      apiStyle: document.querySelector("#reference-api-style"),
      count: document.querySelector("#reference-count"),
      featureName: document.querySelector("#reference-feature-name"),
      httpClient: document.querySelector("#reference-http-client"),
      search: document.querySelector("#reference-search"),
      seedCommand: document.querySelector("#reference-seed-command"),
      tree: document.querySelector("#reference-tree"),
      uiStyle: document.querySelector("#reference-ui-style"),
    };

const ROLE_ICONS = Object.freeze({
  app: "⌂",
  application: "↗",
  api: "⇄",
  client: "⇢",
  composition: "◈",
  domain: "◇",
  feature: "▦",
  http: "⇄",
  infrastructure: "⚙",
  logic: "ƒ",
  model: "◉",
  package: "▣",
  state: "◍",
  ui: "▤",
  view: "▤",
});

const ROLE_TONES = Object.freeze({
  app: "composition",
  application: "application",
  api: "integration",
  client: "integration",
  composition: "composition",
  domain: "domain",
  feature: "feature",
  http: "integration",
  infrastructure: "integration",
  logic: "application",
  model: "domain",
  package: "package",
  state: "state",
  ui: "ui",
  view: "ui",
});

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function token(value) {
  return String(value ?? "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function iconFor(role) {
  const roleToken = token(role);
  const key = Object.keys(ROLE_ICONS).find((candidate) => roleToken.includes(candidate));
  return key ? ROLE_ICONS[key] : "◇";
}

function toneFor(role) {
  const roleToken = token(role);
  const key = Object.keys(ROLE_TONES).find((candidate) => roleToken.includes(candidate));
  return key ? ROLE_TONES[key] : "default";
}

function roleLabel(role) {
  return String(role ?? "reference node")
    .replaceAll(/[-_]+/g, " ")
    .replaceAll(/\b\w/g, (letter) => letter.toUpperCase());
}

function pathLabel(path) {
  return String(path ?? "").split("/").filter(Boolean).at(-1) ?? path;
}

export function buildReferenceTree(nodes) {
  const roots = [];
  const byPath = new Map();

  for (const node of nodes) {
    const entry = { ...node, children: [] };
    byPath.set(node.path, entry);
  }

  for (const node of nodes) {
    const entry = byPath.get(node.path);
    const parentPath = node.path.split("/").slice(0, -1).join("/");
    const parent = byPath.get(parentPath);
    if (parent) parent.children.push(entry);
    else roots.push(entry);
  }

  return roots;
}

function searchableText(node) {
  return [node.path, node.role, node.description, ...(node.rules ?? [])]
    .join(" ")
    .toLocaleLowerCase();
}

export function filterReferenceTree(nodes, query) {
  const needle = String(query ?? "").trim().toLocaleLowerCase();
  if (!needle) return nodes;

  const filterNode = (node) => {
    const children = node.children.map(filterNode).filter(Boolean);
    const matches = searchableText(node).includes(needle);
    if (!matches && children.length === 0) return null;
    return { ...node, children, matches };
  };

  return nodes.map(filterNode).filter(Boolean);
}

function renderRules(rules) {
  if (!rules?.length) return "";
  return `<div class="reference-rules" aria-label="Related rules">${rules
    .map((rule) => `<code class="reference-rule">${escapeHtml(rule)}</code>`)
    .join("")}</div>`;
}

function renderNode(node, searching = false) {
  const children = node.children ?? [];
  const hasChildren = children.length > 0;
  const pathDepth = String(node.path).split("/").length;
  const shouldOpen = searching
    ? true
    : hasChildren && (pathDepth === 1 || node.role === "features" || node.role === "feature");
  const coverage = node.coverage === "enforced" ? "enforced" : "guidance";
  const required = node.template
    ? '<span class="reference-optional">Reference template · not generated</span>'
    : node.required
    ? '<span class="reference-required">Required</span>'
    : '<span class="reference-optional">Optional</span>';
  const childMarkup = hasChildren
    ? `<div class="reference-children">${children
        .map((child) => renderNode(child, searching))
        .join("")}</div>`
    : "";

  return `<details class="reference-node${hasChildren ? " has-children" : " is-leaf"}"${shouldOpen ? " open" : ""}>
    <summary class="reference-node-summary">
      <span class="reference-node-icon tone-${toneFor(node.role)}" aria-hidden="true">${escapeHtml(iconFor(node.role))}</span>
      <span class="reference-node-main">
        <span class="reference-node-name">${escapeHtml(pathLabel(node.path))}</span>
        <code class="reference-node-path">${escapeHtml(node.path)}</code>
      </span>
      <span class="reference-node-role tone-${toneFor(node.role)}">${escapeHtml(roleLabel(node.role))}</span>
      <span class="coverage-badge coverage-${coverage}">${coverage === "enforced" ? "Enforced" : "Guidance"}</span>
      <span class="reference-node-chevron" aria-hidden="true">⌄</span>
    </summary>
    <div class="reference-node-content">
      <p>${escapeHtml(node.description)}</p>
      <div class="reference-node-meta">${required}<span class="reference-kind">${escapeHtml(node.kind)}</span></div>
      ${renderRules(node.rules)}
    </div>
    ${childMarkup}
  </details>`;
}

export function renderReferenceTree(nodes, query = "") {
  const tree = buildReferenceTree(nodes);
  const filtered = filterReferenceTree(tree, query);
  if (filtered.length === 0) {
    return '<p class="reference-empty">No folders or responsibilities match this search.</p>';
  }
  return filtered
    .map((node) => renderNode(node, Boolean(String(query).trim())))
    .join("");
}

function shellQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

function selectedOptions() {
  return {
    apiStyle: elements.apiStyle.value,
    uiStyle: elements.uiStyle.value,
    httpClient: elements.httpClient.value,
  };
}

function seedCommand(featureName, options) {
  return [
    "repoatlas seed",
    `--feature ${shellQuote(featureName)}`,
    `--api-style ${options.apiStyle}`,
    `--ui-style ${options.uiStyle}`,
    `--http-client ${options.httpClient}`,
  ].join(" ");
}

function render() {
  const options = selectedOptions();
  const featureName = elements.featureName.value.trim() || "example";
  if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(featureName)) {
    elements.featureName.setAttribute("aria-invalid", "true");
    elements.tree.innerHTML = '<p class="reference-empty">Use a single folder name starting with a letter; letters, numbers, hyphens and underscores are allowed.</p>';
    elements.count.textContent = "Enter a valid feature folder name";
    elements.seedCommand.textContent = "";
    return;
  }
  elements.featureName.removeAttribute("aria-invalid");
  const reference = createReferenceArchitecture({
    architecture: { profile: "feature-layered", ...options },
    featureName,
  });
  const query = elements.search.value;
  const visibleTree = filterReferenceTree(buildReferenceTree(reference.nodes), query);
  const visibleCount = countNodes(visibleTree);
  const totalCount = reference.nodes.length;

  elements.tree.innerHTML = visibleTree.length
    ? visibleTree.map((node) => renderNode(node, Boolean(query.trim()))).join("")
    : '<p class="reference-empty">No folders or responsibilities match this search.</p>';
  elements.count.textContent = query.trim()
    ? `${visibleCount} of ${totalCount} reference entries`
    : `${totalCount} reference entries`;
  elements.seedCommand.textContent = seedCommand(featureName, options);
}

function countNodes(nodes) {
  return nodes.reduce((count, node) => count + 1 + countNodes(node.children), 0);
}

if (elements?.tree && elements.apiStyle && elements.uiStyle && elements.httpClient) {
  elements.featureName.addEventListener("input", render);
  [elements.apiStyle, elements.uiStyle, elements.httpClient]
    .forEach((control) => control.addEventListener("change", render));
  elements.search.addEventListener("input", render);
  render();
}
