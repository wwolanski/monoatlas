import { parentPort, workerData } from "node:worker_threads";

import { observeProjectConsumers } from "#src/features/repository/typescript.js";

const requests = workerData as Parameters<typeof observeProjectConsumers>[];
parentPort?.postMessage(requests.map((request) => observeProjectConsumers(...request)));
