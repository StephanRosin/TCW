import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { AppConfig } from "../../config.js";
import { getWebcamFrame, type WebcamFrame } from "./webcam-cache.js";

test("getWebcamFrame: without a fresh cache, viewers share one camera attempt per 30 s", async () => {
  const config = { repoRoot: mkdtempSync(join(tmpdir(), "webcam-")) } as AppConfig;
  let calls = 0;
  const failing = async (): Promise<WebcamFrame> => {
    calls += 1;
    throw new Error("camera down");
  };
  const frames = await Promise.all(Array.from({ length: 5 }, () => getWebcamFrame(config, failing)));
  assert.deepEqual(frames, [null, null, null, null, null]);
  assert.equal(await getWebcamFrame(config, failing), null);
  assert.equal(calls, 1, "concurrent and later requests within the window reuse the attempt");
});
