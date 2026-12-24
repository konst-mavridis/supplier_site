"use client";

import Link from "next/link";
import { useActionState } from "react";
import {
  type JsonImportActionState,
  importYupooJsonAction,
} from "./actions";

const initialState: JsonImportActionState = { status: "idle" };

export default function JsonImportForm({
  suppliers,
  r2Configured,
  aiProvider,
}: {
  suppliers: { id: string; name: string; platform: string }[];
  r2Configured: boolean;
  aiProvider: "gemini" | "groq" | "rules-only";
}) {
  const [state, formAction, isPending] = useActionState(
    importYupooJsonAction,
    initialState
  );

  return (
    <div className="space-y-6">
      {state.status === "success" && state.summary && (
        <div className="space-y-3 rounded-xl border border-emerald-800 bg-emerald-950/70 p-5 text-sm">
          <p className="font-semibold text-emerald-300">{state.message}</p>

          <div className="grid gap-3 pt-1 sm:grid-cols-6">
            <div className="rounded-lg bg-slate-950/80 p-3">
              <p className="text-xs text-slate-400">In JSON</p>
              <p className="mt-1 text-xl font-bold text-white">
                {state.summary.totalInFile}
              </p>
            </div>
            <div className="rounded-lg bg-slate-950/80 p-3">
              <p className="text-xs text-slate-400">New Products</p>
              <p className="mt-1 text-xl font-bold text-emerald-400">
                +{state.summary.importedNew}
              </p>
            </div>
            <div className="rounded-lg bg-slate-950/80 p-3">
              <p className="text-xs text-slate-400">Updated</p>
              <p className="mt-1 text-xl font-bold text-sky-400">
                {state.summary.updatedExisting}
              </p>
            </div>
            <div className="rounded-lg bg-slate-950/80 p-3">
              <p className="text-xs text-slate-400">Removed (Discord/Ads)</p>
              <p className="mt-1 text-xl font-bold text-amber-400">
                {state.summary.removedNonProducts}
              </p>
            </div>
            <div className="rounded-lg bg-slate-950/80 p-3">
              <p className="text-xs text-slate-400">R2 Images Linked</p>
              <p className="mt-1 text-xl font-bold text-white">
                {state.summary.imagesLinked}
              </p>
            </div>
            <div className="rounded-lg bg-slate-950/80 p-3">
              <p className="text-xs text-slate-400">Errors</p>
              <p className="mt-1 text-xl font-bold text-slate-200">
                {state.summary.itemErrors}
              </p>
            </div>
          </div>

          {state.summary.blockedSupplierImages > 0 && (
            <p className="rounded-lg border border-amber-800 bg-amber-950/80 p-3 text-xs text-amber-200">
              Confidentiality Guard: Blocked{" "}
              <strong>{state.summary.blockedSupplierImages}</strong> raw{" "}
              <code>yupoo.com</code> / supplier image URL(s) from appearing on
              the public catalog. Upload <code>yupoo_products_r2.json</code>{" "}
              (after running your Cloudflare R2 script) so images load from your
              R2 bucket without exposing Yupoo.
            </p>
          )}

          {state.summary.sampleErrors.length > 0 && (
            <ul className="list-inside list-disc text-xs text-red-300">
              {state.summary.sampleErrors.map((err, i) => (
                <li key={i}>{err}</li>
              ))}
            </ul>
          )}

          <div className="flex flex-wrap gap-3 pt-1">
            <Link
              href="/admin/products"
              className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Manage Products →
            </Link>
            <Link
              href="/products"
              target="_blank"
              className="rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
            >
              Preview Public Catalog ↗
            </Link>
          </div>
        </div>
      )}

      {state.status === "error" && state.message && (
        <p className="rounded-xl border border-red-800 bg-red-950 p-4 text-sm text-red-300">
          {state.message}
        </p>
      )}

      <form
        action={formAction}
        className="space-y-5 rounded-xl border border-slate-800 bg-slate-900 p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-4">
          <div>
            <h2 className="text-lg font-semibold">
              Upload <code>yupoo_products_r2.json</code>
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Automatically scrubs Yupoo/Weidian/Taobao/1688 names &amp; links
              from public product pages while keeping purchase links accessible
              to Admins.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <span className="rounded-full bg-slate-800 px-3 py-1 font-mono text-xs text-slate-300">
              AI Filter:{" "}
              {aiProvider === "gemini"
                ? "Gemini Free API"
                : aiProvider === "groq"
                  ? "Groq Free API"
                  : "Rules Fallback (Add GEMINI_API_KEY)"}
            </span>
            <span className="rounded-full bg-slate-800 px-3 py-1 font-mono text-xs text-slate-300">
              Storage: {r2Configured ? "Cloudflare R2" : "Supabase Fallback"}
            </span>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="supplier_id"
              className="mb-1.5 block text-xs font-medium text-slate-300"
            >
              Private Supplier Attribution *
            </label>
            <select
              id="supplier_id"
              name="supplier_id"
              required
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm"
            >
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.platform.toUpperCase()})
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-slate-500">
              Never shown to customers—used only for Admin tracking &amp;
              fulfillment.
            </p>
          </div>

          <div>
            <label
              htmlFor="product_status"
              className="mb-1.5 block text-xs font-medium text-slate-300"
            >
              Catalog Visibility Status *
            </label>
            <select
              id="product_status"
              name="product_status"
              defaultValue="published"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm"
            >
              <option value="published">
                Published (Immediately visible on public catalog)
              </option>
              <option value="draft">
                Draft (Review in Admin before publishing)
              </option>
            </select>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="default_brand"
              className="mb-1.5 block text-xs font-medium text-slate-300"
            >
              Default Brand (Optional)
            </label>
            <input
              id="default_brand"
              name="default_brand"
              maxLength={100}
              placeholder="Applied when item has no brand"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="default_category"
              className="mb-1.5 block text-xs font-medium text-slate-300"
            >
              Default Category (Optional)
            </label>
            <input
              id="default_category"
              name="default_category"
              maxLength={100}
              placeholder="e.g. Apparel, Outerwear, Footwear"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="json_file"
            className="mb-1.5 block text-xs font-medium text-slate-300"
          >
            Select JSON File (<code>yupoo_products_r2.json</code>)
          </label>
          <input
            id="json_file"
            name="json_file"
            type="file"
            accept=".json,application/json"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-xs text-slate-300 file:mr-3 file:rounded-md file:border-0 file:bg-emerald-500 file:px-3.5 file:py-1.5 file:text-xs file:font-semibold file:text-slate-950 hover:file:bg-emerald-400"
          />
        </div>

        <div>
          <label
            htmlFor="json_text"
            className="mb-1.5 block text-xs font-medium text-slate-400"
          >
            Or Paste JSON Array Directly (Optional)
          </label>
          <textarea
            id="json_text"
            name="json_text"
            rows={5}
            placeholder='[{"title": "Cotton Jacket", "album_url": "https://...", "price_cny": "220", "raw_links": ["https://weidian.com/..."], "images": ["https://pub-xxxx.r2.dev/products/.../0.webp"]}]'
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs"
          />
        </div>

        <label className="flex items-start gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 text-xs text-slate-300">
          <input
            type="checkbox"
            name="enable_ai_cleanup"
            defaultChecked
            value="on"
            className="mt-0.5 h-4 w-4 rounded border-slate-700 bg-slate-900 accent-emerald-500"
          />
          <span>
            <strong className="text-white">
              Enable Free AI Cleanup &amp; Remove Discord/Notice Albums
            </strong>
            <span className="mt-0.5 block text-slate-400">
              Automatically removes supplier Discord/WhatsApp/WeChat/contact
              albums and rewrites descriptions to remove Weidian/Taobao links
              and promotional clutter.
            </span>
          </span>
        </label>

        <button
          type="submit"
          disabled={isPending || suppliers.length === 0}
          className="w-full rounded-lg bg-emerald-500 px-5 py-3 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
        >
          {isPending
            ? "Importing & Sanitizing Catalog..."
            : "Import Products From JSON"}
        </button>
      </form>
    </div>
  );
}
