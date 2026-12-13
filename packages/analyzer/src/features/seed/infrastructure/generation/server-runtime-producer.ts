import type { ArchitectureContentKind, ServerArchitectureConfig } from "#src/features/architecture/index.js";
import { relativeSeedPath } from "#src/features/seed/infrastructure/generation/relative-seed-path.js";
import { generatedEntry } from "#src/features/seed/infrastructure/generation/server-module-files.js";

export function workerExampleProducerUnit(architecture: ServerArchitectureConfig): string | undefined {
  return architecture.workers?.consumers.find(({ handler }) => handler.export === "handleExampleMessage")?.handler.module;
}

export function workerExampleProducerEntries(
  root: string, architecture: ServerArchitectureConfig, unit?: string,
): { kind: "file"; path: string; content: string; contentKind: ArchitectureContentKind; technical: true; reason: { code: string; message: string; }; }[] {
  if (!unit) return [];
  const application = `${architecture.directories.units}/${unit}/${architecture.layers.application}`;
  const useCase = `${application}/publish-example-message.ts`;
  const module = architecture.modules[unit];
  const port = architecture.modules[unit].portsAndAdapters
    ? `${application}/ports/${module.portsAndAdaptersLayout === "directional" ? "out/" : ""}example-queue-port.types.ts`
    : `${application}/publish-example-message-port.types.ts`;
  const contract = `${architecture.directories.shared}/server-runtime.types.ts`;
  return [
    generatedEntry(`${root}/${port}`, `import type { QueueMessage } from "${relativeSeedPath(port, contract)}";

export interface ExampleQueuePublisher {
  enqueue(message: QueueMessage): Promise<void>;
}
`, "example"),
    generatedEntry(`${root}/${useCase}`, `import type { QueueMessage } from "${relativeSeedPath(useCase, contract)}";
import type { ExampleQueuePublisher } from "${relativeSeedPath(useCase, port)}";

export function publishExampleMessage(queue: ExampleQueuePublisher, message: QueueMessage): Promise<void> {
  return queue.enqueue(message);
}
`, "example"),
  ];
}
