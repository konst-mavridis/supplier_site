"use client";

import { useActionState, useEffect, useId, useRef } from "react";
import {
  type SubmitRequestActionState,
  submitGuestProductRequest,
} from "@/app/actions/requests";

const initialState: SubmitRequestActionState = { status: "idle" };

export default function RequestLinkDialog({
  productId,
  productTitle,
  productSlug,
}: {
  productId: string;
  productTitle: string;
  productSlug: string;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [state, formAction, isPending] = useActionState(
    submitGuestProductRequest,
    initialState
  );

  // Safari fallback for declarative <dialog closedby="any"> light-dismiss
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if ("closedBy" in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
    };

    dialog.addEventListener("pointerdown", onPointerDown);
    dialog.addEventListener("pointerup", onPointerUp);
    return () => {
      dialog.removeEventListener("pointerdown", onPointerDown);
      dialog.removeEventListener("pointerup", onPointerUp);
    };
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => dialogRef.current?.showModal()}
        className="w-full rounded-xl bg-emerald-700 px-6 py-3.5 text-sm font-semibold text-white shadow-xs transition hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
      >
        Request Product Link
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        {...({ closedby: "any" } as Record<string, string>)}
        className="m-auto w-full max-w-lg rounded-2xl border border-stone-200 bg-white p-0 text-zinc-900 shadow-2xl"
      >
        <div className="border-b border-stone-200 px-6 py-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                No Account Required
              </p>
              <h1 id={titleId} className="mt-1 text-lg font-bold text-zinc-950">
                Request Verified Product Link
              </h1>
            </div>

            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              aria-label="Close request dialog"
              className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-stone-100 hover:text-zinc-900"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                fill="currentColor"
                className="h-5 w-5"
              >
                <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
              </svg>
            </button>
          </div>
          <p className="mt-1 line-clamp-1 text-xs text-zinc-500">
            Item: <span className="font-medium text-zinc-700">{productTitle}</span>
          </p>
        </div>

        <div className="p-6">
          {state.status === "success" ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                <p className="font-semibold">Request received</p>
                <p className="mt-1 text-emerald-800">{state.message}</p>
                {state.requestId && (
                  <p className="mt-2 font-mono text-xs text-emerald-700">
                    Reference: #{state.requestId}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => dialogRef.current?.close()}
                className="w-full rounded-xl bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-zinc-800"
              >
                Done
              </button>
            </div>
          ) : (
            <form action={formAction} className="space-y-4">
              <input type="hidden" name="product_id" value={productId} />
              <input type="hidden" name="product_title" value={productTitle} />
              <input type="hidden" name="product_slug" value={productSlug} />

              {/* Honeypot field hidden from assistive tech and human visitors */}
              <div className="sr-only" aria-hidden="true">
                <label htmlFor="req-company-website">Company Website</label>
                <input
                  id="req-company-website"
                  name="company_website"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                />
              </div>

              {state.status === "error" && state.message && (
                <p
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"
                >
                  {state.message}
                </p>
              )}

              <div>
                <label
                  htmlFor="req-name"
                  className="mb-1.5 block text-xs font-medium text-zinc-700"
                >
                  Your Name *
                </label>
                <input
                  id="req-name"
                  name="requester_name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={100}
                  autoFocus
                  autoComplete="name"
                  placeholder="Alex Morgan"
                  className="w-full rounded-lg border border-stone-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-5">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="req-method"
                    className="mb-1.5 block text-xs font-medium text-zinc-700"
                  >
                    Contact Via *
                  </label>
                  <select
                    id="req-method"
                    name="contact_method"
                    defaultValue="email"
                    className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2.5 text-sm outline-none focus:border-emerald-700"
                  >
                    <option value="email">Email</option>
                    <option value="discord">Discord</option>
                    <option value="telegram">Telegram</option>
                    <option value="whatsapp">WhatsApp</option>
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <label
                    htmlFor="req-contact"
                    className="mb-1.5 block text-xs font-medium text-zinc-700"
                  >
                    Email or Handle *
                  </label>
                  <input
                    id="req-contact"
                    name="contact_value"
                    type="text"
                    required
                    minLength={3}
                    maxLength={160}
                    placeholder="you@example.com or @username"
                    className="w-full rounded-lg border border-stone-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="req-note"
                  className="mb-1.5 block text-xs font-medium text-zinc-700"
                >
                  Preferred Size, Colorway, or Question (Optional)
                </label>
                <textarea
                  id="req-note"
                  name="note"
                  rows={3}
                  maxLength={1000}
                  placeholder="Optional variant preference or target quantity..."
                  className="w-full rounded-lg border border-stone-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-emerald-700"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => dialogRef.current?.close()}
                  className="rounded-lg border border-stone-300 px-4 py-2.5 text-sm font-medium text-zinc-700 hover:bg-stone-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-800 disabled:opacity-60"
                >
                  {isPending ? "Submitting..." : "Send Request"}
                </button>
              </div>
            </form>
          )}
        </div>
      </dialog>
    </>
  );
}
