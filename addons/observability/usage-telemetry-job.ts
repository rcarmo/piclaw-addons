import workerSource from "./usage-telemetry-worker.bundle.mjs" with { type: "text" };
import { messagesDbPath, type UsageTelemetryConfig } from "./usage-telemetry.js";

export interface TelemetryExportFailure { kind: "usage" | "compaction"; message: string; }

/** One job owned by the existing non-overlapping telemetry tick. Only detached
 * configuration and a database path cross the worker boundary. */
export async function exportTelemetryOffThread(config: UsageTelemetryConfig, dbPath = messagesDbPath()): Promise<TelemetryExportFailure[]> {
  // A static text import puts the full Worker in the AOT output graph and receipt.
  const workerUrl = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }));
  let ownedWorker: Worker | undefined;
  try {
    const worker = ownedWorker = new Worker(workerUrl, { smol: true });
    return await new Promise<TelemetryExportFailure[]>((resolve, reject) => {
      let result: TelemetryExportFailure[] | undefined, failure: Error | undefined;
      worker.addEventListener("message", event => {
        if (event.data?.type !== "complete" || !Array.isArray(event.data.failures)) return;
        result = event.data.failures;
        worker.terminate();
      });
      worker.addEventListener("error", event => {
        event.preventDefault();
        failure = new Error(event.message || "Telemetry worker failed");
        worker.terminate();
      });
      // A completion message alone does not confirm the job's handle lifetime.
      worker.addEventListener("close", () => {
        if (failure) reject(failure);
        else if (result === undefined) reject(new Error("Telemetry worker closed without a completion result"));
        else resolve(result);
      });
      worker.postMessage({ config, dbPath });
    });
  } finally { ownedWorker?.terminate(); URL.revokeObjectURL(workerUrl); }
}
