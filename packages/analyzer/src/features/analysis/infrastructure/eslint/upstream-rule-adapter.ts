import path from "node:path";

import { getRuleControl, isRuleExcepted } from "#src/features/rules/controls.js";

import type { Rule } from "eslint";

interface Route {
  ruleId: string;
  providerMessageId?: string;
  message?: string;
}
type Descriptor = Rule.ReportDescriptor & {
  message?: string;
  messageId?: string;
  monoatlasRoutes?: Route[];
  monoatlasRuleId?: string;
  monoatlasProviderMessageId?: string;
};
type ReportInput = { descriptor: Descriptor; context: Rule.RuleContext; upstreamRule: string; stack: string };
export interface RuleMapping {
  publicIds?: string[];
  messageIds?: Record<string, string>;
  providerMessageIds?: Record<string, string[]>;
  mapReport?: (input: ReportInput) => string | Route | (string | Route)[];
}
type Channel = "default" | "warning" | "error";
type ProviderRule = Rule.RuleModule & { meta?: { monoatlasControls?: boolean; monoatlasUpstreamRule?: string } };

function renderMessage(rule: Rule.RuleModule, descriptor: Descriptor) {
  if (typeof descriptor.message === "string") return descriptor.message;
  const template = rule.meta?.messages?.[descriptor.messageId ?? ""];
  if (typeof template !== "string") {
    throw new TypeError(`Upstream report has no message template for ${descriptor.messageId}`);
  }
  return template.replace(/{{\s*(\w+)\s*}}/g, (_, key: string) => {
    if (!Object.hasOwn(descriptor.data ?? {}, key)) {
      throw new TypeError(`Upstream report is missing message data "${key}"`);
    }
    return String(descriptor.data?.[key]);
  });
}

function routeReport({ mapping, descriptor, context, upstreamRule, stack }: ReportInput & { mapping: RuleMapping }): Route[] {
  if (Array.isArray(descriptor.monoatlasRoutes)) return descriptor.monoatlasRoutes;
  if (typeof descriptor.monoatlasRuleId === "string") {
    return [{
      ruleId: descriptor.monoatlasRuleId,
      ...(descriptor.monoatlasProviderMessageId ? { providerMessageId: descriptor.monoatlasProviderMessageId } : {}),
    }];
  }
  if (typeof mapping.mapReport === "function") {
    const route = mapping.mapReport({ descriptor, context, upstreamRule, stack });
    return (Array.isArray(route) ? route : [route]).map((entry) => typeof entry === "string" ? { ruleId: entry } : entry);
  }
  const publicId = mapping.messageIds?.[descriptor.messageId ?? ""];
  if (!publicId) {
    throw new TypeError(
      `Unmapped upstream diagnostic ${upstreamRule}/${descriptor.messageId ?? "without messageId"}`,
    );
  }
  return [{ ruleId: publicId, providerMessageId: descriptor.messageId }];
}

/**
 * Adapt upstream ESLint reports to MonoAtlas controls before ESLint formats or
 * fixes them. Provider-specific adapters supply explicit messageId mappings or
 * a structural `mapReport` for plugins that emit no messageId.
 */
export function createUpstreamRuleAdapter({
  plugin,
  namespace,
  mappings,
  ruleControls = {},
  root = process.cwd(),
}: { plugin: { rules?: Record<string, unknown> }; namespace: string; mappings: Record<string, RuleMapping>; ruleControls?: object; root?: string }): { meta: { name: string; }; rules: Record<string, ProviderRule>; } {
  if (!plugin?.rules || typeof mappings !== "object" || !mappings) {
    throw new TypeError("An upstream plugin and rule mappings are required");
  }

  const rules: Record<string, ProviderRule> = {};
  for (const [upstreamRule, mapping] of Object.entries(mappings)) {
    const upstream = plugin.rules[upstreamRule] as Rule.RuleModule | undefined;
    if (!upstream || typeof upstream.create !== "function") {
      throw new TypeError(`Unknown upstream ESLint rule: ${upstreamRule}`);
    }
    const publicIds = mapping.publicIds ?? Object.values(mapping.messageIds ?? {});
    if (publicIds.length === 0 && typeof mapping.mapReport !== "function") {
      throw new TypeError(`No public rule IDs are mapped for ${upstreamRule}`);
    }

    const outputIds = publicIds.flatMap((id) => [
      id,
      ...Object.keys(mapping.messageIds ?? {})
        .filter((providerId) => mapping.messageIds?.[providerId] === id)
        .map((providerId) => `${id}::${providerId}`),
      ...(mapping.providerMessageIds?.[id] ?? []).map((providerId) => `${id}::${providerId}`),
    ]);
    const messages = Object.fromEntries(outputIds.map((id) => [id, "{{monoatlasMessage}}"]));
    const passes = new WeakMap<object, { contexts: Map<Channel, Rule.RuleContext>; installed?: boolean }>();
    const createRule = (channel: Channel): ProviderRule => ({
      ...upstream,
      meta: {
        ...upstream.meta,
        monoatlasControls: true,
        monoatlasUpstreamRule: upstreamRule,
        messages: { ...upstream.meta?.messages, ...messages },
      },
      create(context) {
        let pass = passes.get(context.sourceCode);
        if (!pass) {
          pass = { contexts: new Map() };
          passes.set(context.sourceCode, pass);
        }
        pass.contexts.set(channel, context);
        if (pass.installed) return {};
        pass.installed = true;
        const proxy = Object.create(context) as Rule.RuleContext;
        Object.defineProperty(proxy, "report", { configurable: true, value: (descriptor: Descriptor) => {
          const stack = new Error().stack ?? "";
          const routes = routeReport({ mapping, descriptor, context, upstreamRule, stack });
          if (routes.length === 0) throw new TypeError(`Upstream diagnostic ${upstreamRule} has no public requirement route`);
          const filename = path.relative(root, path.resolve(context.getFilename())).split(path.sep).join("/");
          const providerMessage = renderMessage(upstream, descriptor);
          for (const [index, route] of routes.entries()) {
            const ruleId = route?.ruleId;
            if (!publicIds.includes(ruleId)) {
              throw new TypeError(`Adapter for ${upstreamRule} returned unknown rule ID ${ruleId}`);
            }
            const control = getRuleControl(ruleControls, ruleId);
            if (!control.enabled || isRuleExcepted(ruleControls, ruleId, filename)) continue;
            const severity = control.severity === null ? "default" : control.severity === "error" ? "error" : "warning";
            const reportingContext = pass.contexts.get(severity) ?? pass.contexts.get("default") ?? context;

            const data = { ...(descriptor.data ?? {}), monoatlasMessage: route.message ?? providerMessage };
            const providerMessageId = route.providerMessageId ?? descriptor.messageId;
            const outputMessageId = providerMessageId ? `${ruleId}::${providerMessageId}` : ruleId;
            const report = { ...descriptor };
            delete report.monoatlasRuleId;
            delete report.monoatlasProviderMessageId;
            delete report.monoatlasRoutes;
            if (routes.length > 1 || index > 0) {
              delete report.fix;
              delete report.suggest;
            }
            reportingContext.report({ ...report, message: undefined, messageId: outputMessageId, data });
          }
        } });
        return upstream.create(proxy);
      },
    });
    rules[upstreamRule] = createRule("default");
    rules[`${upstreamRule}--monoatlas-error`] = createRule("error");
    rules[`${upstreamRule}--monoatlas-warning`] = createRule("warning");
  }

  return { meta: { name: namespace }, rules };
}
