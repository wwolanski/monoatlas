import { relativeSeedPath } from "#src/infrastructure/generation/relative-seed-path.js";
import { generatedEntry } from "#src/infrastructure/generation/server-module-files.js";

export function workerExampleProducerUnit(architecture) {
  return architecture.workers?.consumers.find(({ handler }) => handler.export === "handleExampleMessage")?.handler.module;
}

export function workerExampleProducerEntries(root, architecture, unit) {
  if (!unit) return [];
  const application = `${architecture.directories.units}/${unit}/${architecture.layers.application}`;
  const useCase = `${application}/publish-example-message.ts`;
  const port = architecture.modules[unit].portsAndAdapters
    ? `${application}/ports/example-queue.types.ts` : `${application}/publish-example-message.types.ts`;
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
