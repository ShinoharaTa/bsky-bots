import { createServer, type Server } from "node:http";
import { checkHealth } from "./healthcheck.js";
import { readState } from "./state.js";

/**
 * 外から死活を見るための HTTP。GET /healthz だけを返す。
 * 判定は healthcheck と同じ（状態ファイルが 90 秒以内に書かれていて ready）。
 * 認証が無いので、ログインの失敗理由や認証情報のハッシュは返さない。
 */

export interface HealthServerOptions {
  host: string;
  port: number;
  stateDir: string;
  now?: () => number;
}

export function healthResponse(
  stateDir: string,
  now: number,
): { status: number; body: object } {
  const healthy = checkHealth(stateDir, now);
  const state = readState(stateDir);
  return {
    status: healthy ? 200 : 503,
    body: {
      status: healthy ? "ok" : "unhealthy",
      mode: state?.mode ?? null,
      updatedAt:
        typeof state?.ts === "number" ? new Date(state.ts).toISOString() : null,
      jobs: (state?.jobs ?? []).map((job) => ({
        name: job.name,
        next: job.next,
        running: job.running,
        lastExit: job.lastExit,
        lastRunAt: job.lastRunAt,
        login: job.login?.result ?? null,
      })),
    },
  };
}

export function startHealthServer(options: HealthServerOptions): Server {
  const now = options.now ?? Date.now;
  const server = createServer((req, res) => {
    const send = (status: number, body: object) => {
      res.writeHead(status, {
        "content-type": "application/json",
        "cache-control": "no-store",
      });
      res.end(req.method === "HEAD" ? undefined : `${JSON.stringify(body)}\n`);
    };
    if (req.url?.split("?")[0] !== "/healthz") {
      send(404, { status: "not_found" });
    } else if (req.method !== "GET" && req.method !== "HEAD") {
      send(405, { status: "method_not_allowed" });
    } else {
      const { status, body } = healthResponse(options.stateDir, now());
      send(status, body);
    }
  });
  server.listen(options.port, options.host);
  return server;
}
