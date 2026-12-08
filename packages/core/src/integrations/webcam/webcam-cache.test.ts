import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { mock, test } from "node:test";
import type { AppConfig } from "../../config.js";
import { getWebcamFrame, webcamCacheFile, type WebcamFrame } from "./webcam-cache.js";

// A mocked clock per test; each test starts a day later, so the shared direct attempt never leaks.
let day = 0;
function withClock(run: (config: AppConfig) => Promise<void>): () => Promise<void> {
  return async () => {
    day += 1;
    mock.timers.enable({ apis: ["Date"], now: day * 86_400_000 });
    const repoRoot = mkdtempSync(join(tmpdir(), "webcam-"));
    try {
      await run({ repoRoot } as AppConfig);
    } finally {
      mock.timers.reset();
      rmSync(repoRoot, { recursive: true, force: true });
    }
  };
}

function cacheFile(config: AppConfig, body: string, ageMs: number): void {
  const file = webcamCacheFile(config);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
  const at = (Date.now() - ageMs) / 1000;
  utimesSync(file, at, at);
}

const frame = (text: string): WebcamFrame => ({ body: Buffer.from(text), contentType: "image/jpeg" });

test("one shared camera attempt per 30 s; a new one after the window", withClock(async (config) => {
  let calls = 0;
  const failing = async (): Promise<WebcamFrame> => {
    calls += 1;
    throw new Error("camera down");
  };
  assert.deepEqual(await Promise.all(Array.from({ length: 5 }, () => getWebcamFrame(config, failing))), [null, null, null, null, null]);
  mock.timers.tick(29_000);
  assert.equal(await getWebcamFrame(config, failing), null);
  assert.equal(calls, 1, "within the window the attempt is reused");
  mock.timers.tick(1_000);
  assert.equal((await getWebcamFrame(config, async () => frame("new")))?.body.toString(), "new", "after 30 s the camera is asked again");
}));

test("fresh poller image without camera; stale one only as fallback", withClock(async (config) => {
  let calls = 0;
  const camera = async (): Promise<WebcamFrame> => {
    calls += 1;
    throw new Error("camera down");
  };
  cacheFile(config, "fresh", 5_000);
  assert.equal((await getWebcamFrame(config, camera))?.body.toString(), "fresh");
  assert.equal(calls, 0);
  cacheFile(config, "stale", 60_000);
  assert.equal((await getWebcamFrame(config, camera))?.body.toString(), "stale");
  assert.equal(calls, 1);
}));
