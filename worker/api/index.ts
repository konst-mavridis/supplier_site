import type { IncomingMessage, ServerResponse } from "node:http";

export default function handler(_req: IncomingMessage, res: ServerResponse) {
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(
    JSON.stringify({
      ok: true,
      service: "supplierhub-worker",
      runtime: "vercel-serverless",
      endpoints: {
        health: "GET /",
        tick: "POST /api/tick (Bearer WORKER_TRIGGER_SECRET or CRON_SECRET)",
      },
    })
  );
}
