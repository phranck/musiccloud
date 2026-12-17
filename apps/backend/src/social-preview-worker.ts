/** Jimp's decode, rasterization and JPEG encode are synchronous CPU work. Keep them off the HTTP thread. */
import { parentPort, workerData } from "node:worker_threads";
import wordmark from "../assets/social-wordmark.png";
import { getFont } from "./lib/artwork-text.js";
import { type RenderInput, renderPreview } from "./services/social-preview/render.js";

async function run(input: RenderInput) {
  const result = await renderPreview(input, await getFont("RobotoCondensed-Preview.woff"), Buffer.from(wordmark));
  parentPort?.postMessage(result);
}

void run(workerData);
