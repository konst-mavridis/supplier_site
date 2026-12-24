# SupplierHub (`supplier_site`)

Scalable multi-supplier product discovery, canonical catalog management, guest sourcing request workflow, and background synchronization platform built with **Next.js 16**, **Supabase Cloud (PostgreSQL 17, Auth, RLS, Storage)**, and an isolated **Node.js + TypeScript Queue Worker**.

---

## Architecture Overview

1. **Public Discovery App (`app/`):**
   - Next.js 16.5 App Router with `cacheComponents: true` (`"use cache"`, `cacheLife`, `cacheTag`, `updateTag`) and Partial Prerendering (`partialPrefetching: true`).
   - Public routes (`/`, `/products`, `/products/[slug]`) are open to unauthenticated guests.
   - Confidential supplier details (`suppliers`, `supplier_products`, `source_url`, `base_url`) are blocked at the PostgreSQL RLS layer and projected exclusively through column-whitelisted `SECURITY DEFINER` functions (`get_public_product_images`, `get_public_product_offer_summaries`).
   - Guest "Request Product Link" flow uses an accessible native `<dialog>` modal, honeypot spam protection, salted SHA-256 IP rate limiting (`submit_product_request` RPC), and server-only Discord webhook notifications.

2. **Admin Control Center (`app/admin/`):**
   - Edge session refresh + `/admin` auth gate in `proxy.ts`, backed by server-verified `requireAdmin()` (`supabase.auth.getUser()` + `profiles.role === 'admin'`) on every layout, page, and Server Action.
   - Modules: Operations Overview (`/admin`), Suppliers (`/admin/suppliers`), Canonical Products & Images/Offers (`/admin/products`), Match Review Queue (`/admin/reviews`), Sync Jobs & Errors (`/admin/syncs`), and Link Requests (`/admin/requests`).

3. **Background Sync Worker (`worker/`):**
   - Polls `sync_runs` via `FOR UPDATE SKIP LOCKED` (`claim_sync_run`), maintains ownership heartbeats (`heartbeat_sync_run`), aborts via `AbortSignal` and never finishes jobs if ownership is lost, runs advisory-locked stale job recovery (`recover_stale_sync_runs`), and schedules exponential-backoff retries (`finish_sync_run`).
   - Modular authorized adapters (`YupooAdapter`, `FindQcAdapter`) enforce HTTPS domain allowlists, `robots.txt`, polite delays, `429 Retry-After`, and halt immediately on `401`/`403` or anti-bot/CAPTCHA challenges.
   - Multi-signal matching engine requires corroborating brand + non-title signals before auto-matching; title-only or uncertain matches route to `supplier_product_matches` for human review.

---

## Local Development

### 1. Environment Setup

Copy `.env.example` to `.env` and `worker/.env.example` to `worker/.env`:

```bash
cp .env.example .env
cp worker/.env.example worker/.env
```

- Root `.env` uses `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_*`).
- `worker/.env` **must** use `SUPABASE_SERVICE_ROLE_KEY` (`sb_secret_*`) — never a publishable key.

### 2. Database Migrations

SQL migrations live in `supabase/migrations/`:

- `20261222000000_baseline_schema_reference.sql`
- `20261223000100_harden_rls_rpcs_and_indexes.sql`
- `20261223000200_product_requests_and_submission_rpc.sql`

### 3. Run Web App & Worker

```bash
# Terminal 1 — Next.js 16 web application
npm install
npm run dev

# Terminal 2 — Background queue worker
cd worker
npm install
npm run test:connection
npm run dev
```

---

## Quality Assurance & Verification

```bash
# Root TypeScript, ESLint, Unit Tests, and Production Build
npm run typecheck
npm run lint
npm test
npm run build

# Worker TypeScript and Queue/Pipeline Tests
cd worker
npm run typecheck
npm test
```

---

## Production Deployment Guide

### 1. Supabase Production Checklist
- Apply all migrations in `supabase/migrations/` in timestamp order.
- Enable **Leaked Password Protection** (HaveIBeenPwned check) under **Supabase Dashboard → Authentication → Providers / Attack Protection**.
- Configure Site URL and Redirect URLs (`https://your-domain.com/auth/callback`) under **Authentication → URL Configuration**.
- Enable automated daily PITR / database backups in **Project Settings → Database → Backups**.
- Confirm `product-images` bucket remains `public = true` with `5 MB` file size limit and `image/jpeg, image/png, image/webp, image/avif` MIME restrictions.

### 2. Next.js 16 Hosting (Vercel or Node.js Server)
- Deploy the repository root (Node.js 22+ runtime; do not set `runtime = 'edge'` as `cacheComponents: true` requires the Node.js runtime).
- Configure environment variables:
  - `NEXT_PUBLIC_SUPABASE_URL`
  - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
  - `NEXT_PUBLIC_SITE_URL` (`https://your-domain.com`)
  - `DISCORD_WEBHOOK_URL` *(server-only)*
  - `REQUEST_RATE_LIMIT_SALT` *(random 32+ char secret, server-only)*
  - `WORKER_SITE_URL` (`https://worker-alpha-three.vercel.app`)
  - `WORKER_TRIGGER_SECRET` *(shared 32+ char secret matching the worker Vercel project)*

### 3A. Separate Vercel Serverless Worker Deployment (`https://worker-alpha-three.vercel.app`)
- In Vercel Project Settings for the worker deployment:
  - Set **Root Directory** to `worker`.
  - Add Environment Variables:
    - `SUPABASE_URL`
    - `SUPABASE_SERVICE_ROLE_KEY` (`sb_secret_...`)
    - `WORKER_ID` (`vercel-worker`)
    - `WORKER_TRIGGER_SECRET` *(same 32+ char secret set on the Next.js site)*
    - `CRON_SECRET` *(same 32+ char secret, used automatically by Vercel Cron)*
    - `SERVERLESS_TIME_BUDGET_MS` (`44000` for Hobby 60s limit; up to `240000` on Vercel Pro)
    - `DISCORD_WEBHOOK_URL` *(optional)*
- How it works on Vercel:
  - `GET /` serves the safe readiness check (`worker/api/index.ts`).
  - `POST /api/tick` (`worker/api/tick.ts`, `maxDuration: 60`) authenticates `Authorization: Bearer <WORKER_TRIGGER_SECRET>`, recovers stale jobs, claims a queued job atomically, imports unseen items incrementally within the 44s serverless budget (persisting each item immediately so work is never lost), and automatically chains continuation batches for large catalogs (75+ albums).
  - Clicking **Start Manual Sync**, **Sync Now**, **Retry**, or **Wake Remote Worker** in `/admin/syncs` automatically triggers `https://worker-alpha-three.vercel.app/api/tick` in the background via Next.js 16 `after()`, backed by the daily Vercel Cron in `worker/vercel.json`.

### 3B. Optional Long-Running Container / VPS Worker Hosting (Docker / Railway / Fly.io)
- Build and run `worker/Dockerfile` (runs as non-root `worker` user) with root directory set to `worker/`.
- Configure `worker/.env` variables in your host's secret manager (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY=sb_secret_...`, unique `WORKER_ID` per replica, `DISCORD_WEBHOOK_URL`, and optional threshold overrides).
- Ensure your process supervisor sends `SIGTERM` on deploy/restart and allows at least `SHUTDOWN_GRACE_MS` (default 20s) before `SIGKILL` so active imports finish or release cleanly.
- Monitor structured JSON stdout logs (`level: "error"`, `event: "job.failed"`, `event: "queue.stale_runs_recovered"`) and Discord alert webhooks.
