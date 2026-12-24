import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FindQcAdapter } from "../adapters/findqc";
import {
  AdapterComplianceError,
  AdapterTransientError,
  CompliantHttpClient,
  isDisallowedByRobotsTxt,
} from "../adapters/types";
import {
  YupooAdapter,
  buildCanonicalYupooAlbumUrl,
} from "../adapters/yupoo";
import {
  constantTimeBearerCheck,
  routeWorkerHttpRequest,
} from "../http-handler";
import { deduplicateBatch } from "../pipeline/deduplicate";
import { matchAgainstCanonicalCatalog } from "../pipeline/match";
import { normalizeExtractedProduct } from "../pipeline/normalize";
import type { SyncRun } from "../queue/claim";
import type { SyncResult } from "../queue/finish";
import { WorkerQueueRunner } from "../queue/runner";
import {
  buildConfidentialStoragePath,
  validateImageBuffer,
} from "../storage/images";

describe("Worker Queue Engine", () => {
  it("handles empty queue and shuts down gracefully on signal", async () => {
    let claims = 0;
    const runner = new WorkerQueueRunner(
      {
        claim: async () => {
          claims++;
          if (claims >= 2) {
            runner.requestShutdown("SIGINT");
          }
          return null;
        },
        heartbeat: async () => true,
        finish: async () => true,
        recover: async () => 0,
        processJob: async () => ({
          result: {
            status: "succeeded",
            totalFound: 0,
            totalImported: 0,
            totalUpdated: 0,
            totalSkipped: 0,
            totalErrors: 0,
          },
        }),
      },
      {
        workerId: "test-worker-empty",
        pollIntervalMs: 20,
        heartbeatIntervalMs: 100,
        recoveryIntervalMs: 500,
        maxConsecutiveHeartbeatErrors: 3,
      }
    );

    await runner.runLoop();
    assert.equal(runner.isStopping, true);
    assert.ok(claims >= 2);
  });

  it("processes a claimed job successfully and reports stats", async () => {
    const finishedCalls: SyncResult[] = [];
    const job: SyncRun = {
      id: "11111111-1111-4111-8111-111111111111",
      supplier_id: "22222222-2222-4222-8222-222222222222",
      status: "running",
      attempts: 1,
      max_attempts: 3,
      worker_id: "worker-1",
    };

    const runner = new WorkerQueueRunner(
      {
        claim: async () => null,
        heartbeat: async () => true,
        finish: async (_id, result) => {
          finishedCalls.push(result);
          return true;
        },
        recover: async () => 0,
        processJob: async () => ({
          supplierName: "Authorized Store",
          result: {
            status: "succeeded",
            totalFound: 5,
            totalImported: 3,
            totalUpdated: 1,
            totalSkipped: 1,
            totalErrors: 0,
          },
        }),
      },
      {
        workerId: "worker-1",
        pollIntervalMs: 50,
        heartbeatIntervalMs: 50,
        recoveryIntervalMs: 1000,
        maxConsecutiveHeartbeatErrors: 3,
      }
    );

    const outcome = await runner.executeSingleJob(job);
    assert.equal(outcome, "finished");
    assert.equal(finishedCalls.length, 1);
    assert.equal(finishedCalls[0].status, "succeeded");
    assert.equal(finishedCalls[0].totalImported, 3);
  });

  it("aborts processing and NEVER calls finishSyncRun after losing ownership", async () => {
    let finishCalled = false;
    let signalAborted = false;

    const job: SyncRun = {
      id: "33333333-3333-4333-8333-333333333333",
      supplier_id: "22222222-2222-4222-8222-222222222222",
      status: "running",
      attempts: 1,
      max_attempts: 3,
      worker_id: "worker-1",
    };

    const runner = new WorkerQueueRunner(
      {
        claim: async () => null,
        heartbeat: async () => false, // Simulate lost ownership in DB
        finish: async () => {
          finishCalled = true;
          return true;
        },
        recover: async () => 0,
        processJob: async (_job, signal) => {
          await new Promise<void>((resolve) => {
            signal.addEventListener(
              "abort",
              () => {
                signalAborted = true;
                resolve();
              },
              { once: true }
            );
          });
          return {
            result: {
              status: "succeeded",
              totalFound: 0,
              totalImported: 0,
              totalUpdated: 0,
              totalSkipped: 0,
              totalErrors: 0,
            },
          };
        },
      },
      {
        workerId: "worker-1",
        pollIntervalMs: 50,
        heartbeatIntervalMs: 25,
        recoveryIntervalMs: 1000,
        maxConsecutiveHeartbeatErrors: 3,
      }
    );

    const outcome = await runner.executeSingleJob(job);
    assert.equal(outcome, "ownership_lost");
    assert.equal(signalAborted, true);
    assert.equal(finishCalled, false);
  });

  it("marks transient failures retryable when attempts < max_attempts, and non-retryable on compliance errors", async () => {
    const finishes: SyncResult[] = [];
    const makeRunner = (errToThrow: Error) =>
      new WorkerQueueRunner(
        {
          claim: async () => null,
          heartbeat: async () => true,
          finish: async (_id, res) => {
            finishes.push(res);
            return true;
          },
          recover: async () => 0,
          processJob: async () => {
            throw errToThrow;
          },
        },
        {
          workerId: "worker-retry",
          pollIntervalMs: 50,
          heartbeatIntervalMs: 200,
          recoveryIntervalMs: 1000,
          maxConsecutiveHeartbeatErrors: 3,
        }
      );

    const jobAttempt1: SyncRun = {
      id: "44444444-4444-4444-8444-444444444444",
      supplier_id: "22222222-2222-4222-8222-222222222222",
      status: "running",
      attempts: 1,
      max_attempts: 3,
      worker_id: "worker-retry",
    };

    await makeRunner(
      new AdapterTransientError("Rate limited", "HTTP_429_RATE_LIMITED", 90)
    ).executeSingleJob(jobAttempt1);

    await makeRunner(
      new AdapterComplianceError("Forbidden", "HTTP_403_RESTRICTED")
    ).executeSingleJob(jobAttempt1);

    assert.equal(finishes[0].retryable, true);
    assert.equal(finishes[0].retryDelaySeconds, 90);
    assert.equal(finishes[1].retryable, false);
  });

  it("prevents double-claiming across multiple concurrent workers", async () => {
    const queue: SyncRun[] = Array.from({ length: 6 }, (_, idx) => ({
      id: `00000000-0000-4000-8000-00000000000${idx + 1}`,
      supplier_id: "22222222-2222-4222-8222-222222222222",
      status: "queued",
      attempts: 0,
      max_attempts: 3,
      worker_id: null,
    }));

    const processedBy = new Map<string, string[]>();

    function createWorker(workerId: string) {
      const runner = new WorkerQueueRunner(
        {
          claim: async () => {
            const next = queue.shift() ?? null;
            if (!next) {
              runner.requestShutdown("QUEUE_DRAINED");
              return null;
            }
            return { ...next, status: "running", attempts: 1, worker_id: workerId };
          },
          heartbeat: async () => true,
          finish: async (runId) => {
            const list = processedBy.get(runId) ?? [];
            list.push(workerId);
            processedBy.set(runId, list);
            return true;
          },
          recover: async () => 0,
          processJob: async () => {
            await new Promise((r) => setTimeout(r, 10));
            return {
              result: {
                status: "succeeded",
                totalFound: 1,
                totalImported: 1,
                totalUpdated: 0,
                totalSkipped: 0,
                totalErrors: 0,
              },
            };
          },
        },
        {
          workerId,
          pollIntervalMs: 10,
          heartbeatIntervalMs: 100,
          recoveryIntervalMs: 5000,
          maxConsecutiveHeartbeatErrors: 3,
        }
      );
      return runner;
    }

    const w1 = createWorker("worker-alpha");
    const w2 = createWorker("worker-beta");
    await Promise.all([w1.runLoop(), w2.runLoop()]);

    assert.equal(processedBy.size, 6);
    for (const owners of processedBy.values()) {
      assert.equal(owners.length, 1);
    }
  });
});

describe("Adapters, Compliance, Matching Engine & Image Validation", () => {
  it("enforces robots.txt disallow and halts immediately on anti-bot/CAPTCHA pages", async () => {
    assert.equal(
      isDisallowedByRobotsTxt("User-agent: *\nDisallow: /private", "/private/albums"),
      true
    );
    assert.equal(
      isDisallowedByRobotsTxt("User-agent: *\nDisallow: /private", "/albums/123"),
      false
    );

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/robots.txt")) {
        return new Response("User-agent: *\nAllow: /", { status: 200 });
      }
      return new Response(
        "<html><body><div class='cf-turnstile'>Verify you are human</div></body></html>",
        { status: 200 }
      );
    };

    const client = new CompliantHttpClient(mockFetch);
    await assert.rejects(
      () =>
        client.getText("https://demo.x.yupoo.com/albums", ["yupoo.com"], {
          signal: new AbortController().signal,
          timeoutMs: 5000,
          requestDelayMs: 0,
          maxItems: 10,
        }),
      (err: unknown) =>
        err instanceof AdapterComplianceError &&
        err.code === "ANTIBOT_CHALLENGE_DETECTED"
    );
  });

  it("discovers and extracts authorized Yupoo and FindQC items and deduplicates batches", async () => {
    const yupooAdapter = new YupooAdapter();
    const mockYupooFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/robots.txt")) {
        return new Response("User-agent: *\nAllow: /", { status: 200 });
      }
      if (url.endsWith("/albums")) {
        return new Response(
          `<a href="/albums/987654?uid=1" title="Merino Knit Sweater ¥320">Album</a>
           <a href="/albums/987654?uid=1">Duplicate Link</a>`,
          { status: 200 }
        );
      }
      return new Response(
        `<html>
          <h2 class="showalbumheader__gallerytitle">Merino Knit Sweater ¥320</h2>
          <div class="showalbumheader__gallerysubtitle">Code: MKS-204 | Sizes: S, M, L</div>
          <img data-origin-src="//photo.yupoo.com/store/item1.jpg" />
        </html>`,
        { status: 200 }
      );
    };

    const supplier = {
      id: "sup-1",
      name: "Authorized Yupoo",
      slug: "auth-yupoo",
      platform: "yupoo" as const,
      base_url: "https://store.x.yupoo.com",
      status: "active" as const,
      sync_config: { defaultBrand: "Nordic Studio", defaultCategory: "Knitwear" },
    };

    const ctx = {
      signal: new AbortController().signal,
      timeoutMs: 5000,
      requestDelayMs: 0,
      maxItems: 10,
      fetchFn: mockYupooFetch,
    };

    const discovered = await yupooAdapter.discover(supplier, ctx);
    assert.equal(discovered.length, 1);
    assert.equal(discovered[0].externalId, "987654");
    assert.equal(
      discovered[0].sourceUrl,
      "https://store.x.yupoo.com/albums/987654?uid=1"
    );

    // Regression check: *.x.yupoo.com MUST preserve/inject ?uid=1 to avoid HTTP 404
    assert.equal(
      buildCanonicalYupooAlbumUrl(
        "/albums/245110598?uid=1&isSubCate=false",
        new URL("https://firerep.x.yupoo.com/albums/")
      ),
      "https://firerep.x.yupoo.com/albums/245110598?uid=1"
    );

    const extracted = await yupooAdapter.extract(discovered[0], supplier, ctx);
    const normalized = normalizeExtractedProduct(extracted);
    assert.equal(normalized.price, 320);
    assert.equal(normalized.currency, "CNY");
    assert.equal(normalized.modelCode, "MKS-204");
    assert.equal(normalized.imageUrls.length, 1);

    const findqcAdapter = new FindQcAdapter();
    const findqcDiscovered = await findqcAdapter.discover(
      {
        ...supplier,
        platform: "findqc",
        base_url: "https://findqc.com/catalog.json",
      },
      {
        ...ctx,
        fetchFn: async (input) => {
          if (String(input).endsWith("/robots.txt")) {
            return new Response("", { status: 404 });
          }
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: "fqc-10",
                  title: "Technical Shell Jacket",
                  brand: "Arc Studio",
                  category: "Outerwear",
                  price: 450,
                  currency: "CNY",
                  images: ["https://img.findqc.com/shell.webp"],
                },
              ],
            }),
            { status: 200 }
          );
        },
      }
    );
    assert.equal(findqcDiscovered.length, 1);

    const dedup = deduplicateBatch([normalized, normalized]);
    assert.equal(dedup.unique.length, 1);
    assert.equal(dedup.duplicatesRemoved, 1);
  });

  it("never auto-merges products on title similarity alone, requiring corroborated signals", () => {
    const thresholds = { autoMatchThreshold: 0.88, reviewThreshold: 0.55 };
    const canonical = [
      {
        id: "prod-1",
        title: "Merino Knit Sweater",
        slug: "merino-knit-sweater",
        brand: "Nordic Studio",
        category: "Knitwear",
        attributes: { model_code: "MKS-204", sizes: "S, M, L" },
      },
    ];

    // Case 1: Identical title, but NO brand or model code => must go to REVIEW, never auto_matched
    const titleOnlyItem = normalizeExtractedProduct({
      externalId: "1",
      sourceUrl: "https://a.x.yupoo.com/albums/1",
      title: "Merino Knit Sweater",
      brand: null,
      category: null,
      imageUrls: [],
      rawData: {},
    });
    const evalTitleOnly = matchAgainstCanonicalCatalog(
      titleOnlyItem,
      canonical,
      thresholds
    );
    assert.equal(evalTitleOnly.decision, "review");

    // Case 2: Corroborated brand + model_code + category + title => auto_matched
    const corroboratedItem = normalizeExtractedProduct({
      externalId: "2",
      sourceUrl: "https://a.x.yupoo.com/albums/2",
      title: "Merino Knit Sweater",
      brand: "Nordic Studio",
      category: "Knitwear",
      attributes: { model_code: "MKS-204", sizes: "S, M, L" },
      imageUrls: [],
      rawData: {},
    });
    const evalCorroborated = matchAgainstCanonicalCatalog(
      corroboratedItem,
      canonical,
      thresholds
    );
    assert.equal(evalCorroborated.decision, "auto_matched");
    assert.equal(evalCorroborated.candidateProductId, "prod-1");
  });

  it("parses PNG dimensions and generates confidential content-addressed storage paths", () => {
    // Minimal 24-byte PNG header + IHDR for a 640x480 image
    const pngBytes = new Uint8Array(24);
    pngBytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    const view = new DataView(pngBytes.buffer);
    view.setUint32(16, 640, false);
    view.setUint32(20, 480, false);

    const validated = validateImageBuffer(pngBytes);
    assert.equal(validated.mimeType, "image/png");
    assert.equal(validated.width, 640);
    assert.equal(validated.height, 480);

    const path = buildConfidentialStoragePath(
      "550e8400-e29b-41d4-a716-446655440000",
      validated.contentHash,
      validated.extension
    );
    assert.equal(path.startsWith("products/550e8400-e29b-41d4-a716-446655440000/"), true);
    assert.equal(path.includes("yupoo"), false);
  });

  it("handles HTTP healthchecks and enforces Bearer auth on /api/tick", async () => {
    assert.equal(
      constantTimeBearerCheck("Bearer super-secret-token-12345", [
        "super-secret-token-12345",
      ]),
      true
    );
    assert.equal(
      constantTimeBearerCheck("Bearer wrong-token", [
        "super-secret-token-12345",
      ]),
      false
    );

    const makeMockRes = () => {
      let statusCode = 200;
      let body = "";
      const headers: Record<string, string> = {};
      return {
        get statusCode() {
          return statusCode;
        },
        set statusCode(code: number) {
          statusCode = code;
        },
        setHeader(k: string, v: string) {
          headers[k] = v;
        },
        end(chunk?: string) {
          body = chunk ?? "";
        },
        readJson: () => JSON.parse(body),
      };
    };

    const healthRes = makeMockRes();
    await routeWorkerHttpRequest(
      { url: "/", method: "GET", headers: {} } as never,
      healthRes as never
    );
    assert.equal(healthRes.statusCode, 200);
    assert.equal(healthRes.readJson().ok, true);

    process.env.WORKER_TRIGGER_SECRET = "unit-test-secret-0123456789";
    const unauthRes = makeMockRes();
    await routeWorkerHttpRequest(
      { url: "/api/tick", method: "POST", headers: {} } as never,
      unauthRes as never
    );
    assert.equal(unauthRes.statusCode, 401);
  });
});
