import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startHealthServer } from "./health-server.js";
import { writeState } from "./state.js";

const NOW = Date.parse("2026-12-22T00:00:00Z");

let stateDir: string;
let server: Server;
let base: string;

beforeEach(async () => {
  stateDir = mkdtempSync(join(tmpdir(), "health-test-"));
  server = startHealthServer({
    host: "127.0.0.1",
    port: 0,
    stateDir,
    now: () => NOW,
  });
  await once(server, "listening");
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(() => {
  server.close();
  server.closeAllConnections();
  rmSync(stateDir, { recursive: true, force: true });
});

function save(ts: number) {
  writeState(stateDir, {
    ts,
    ready: true,
    mode: "live",
    pid: 1,
    jobs: [
      {
        name: "jiho",
        next: null,
        running: false,
        lastExit: 0,
        lastRunAt: null,
        login: {
          result: "failed",
          at: null,
          fp: "fingerprint",
          reason: "some reason",
        },
      },
    ],
  });
}

describe("GET /healthz", () => {
  it("状態ファイルが新しければ 200。ログインの理由と fp は返さない", async () => {
    save(NOW - 1000);
    const res = await fetch(`${base}/healthz`);
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(JSON.parse(text)).toMatchObject({
      status: "ok",
      mode: "live",
      jobs: [{ name: "jiho", lastExit: 0, login: "failed" }],
    });
    expect(text).not.toContain("fingerprint");
    expect(text).not.toContain("some reason");
  });

  it("状態ファイルが無い・古いなら 503", async () => {
    expect((await fetch(`${base}/healthz`)).status).toBe(503);
    save(NOW - 120_000);
    expect((await fetch(`${base}/healthz`)).status).toBe(503);
  });

  it("ほかのパスは 404、GET / HEAD 以外は 405", async () => {
    expect((await fetch(`${base}/`)).status).toBe(404);
    expect((await fetch(`${base}/healthz`, { method: "POST" })).status).toBe(
      405,
    );
  });
});
