import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { RenderInput } from "./render.js";

/** tsup emits this entry beside server.js. Each cold render releases its decoded image on exit. */
export function renderOffThread(input: RenderInput): Promise<{ jpeg: Buffer; usedArtwork: boolean }> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(join(__dirname, "social-preview-worker.js"), { workerData: input });
    worker.once("error", reject);
    worker.once("exit", (code) => {
      if (code !== 0) reject(new Error(`Preview worker exited with code ${code}`));
    });
    worker.once("message", ({ jpeg, usedArtwork }) => resolve({ jpeg: Buffer.from(jpeg), usedArtwork }));
  });
}
