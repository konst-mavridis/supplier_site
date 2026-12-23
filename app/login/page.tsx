
import { login } from "./actions";
import Link from "next/link";
import { Suspense } from "react";

async function LoginMessages({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; message?: string; next?: string }>;
}) {
  const params = await searchParams;

  return (
    <>
      {params.next && (
        <input type="hidden" name="next" value={params.next} form="login-form" />
      )}
      {params.error && (
        <p className="rounded-lg bg-red-950 p-3 text-sm text-red-300">
          {params.error}
        </p>
      )}

      {params.message && (
        <p className="rounded-lg bg-emerald-950 p-3 text-sm text-emerald-300">
          {params.message}
        </p>
      )}
    </>
  );
}

export default function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; message?: string; next?: string }>;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 text-white">
      <div className="w-full max-w-md space-y-8 rounded-2xl border border-slate-800 bg-slate-900 p-8">
        <div className="text-center">
          <Link href="/" className="inline-block text-3xl font-bold">
            Supplier<span className="text-emerald-400">Hub</span>
          </Link>
          <p className="mt-3 text-slate-400">Sign in to your account</p>
        </div>

        <Suspense fallback={null}>
          <LoginMessages searchParams={searchParams} />
        </Suspense>

        <form id="login-form" action={login} className="space-y-5">
          <div>
            <label htmlFor="email" className="mb-2 block text-sm">
              Email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-3 outline-none focus:border-emerald-500"
              placeholder="you@example.com"
            />
          </div>

          <div>
            <label htmlFor="password" className="mb-2 block text-sm">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-3 outline-none focus:border-emerald-500"
              placeholder="Your password"
            />
          </div>

          <button
            type="submit"
            className="w-full rounded-lg bg-emerald-500 py-3 font-semibold text-slate-950 hover:bg-emerald-400"
          >
            Sign in
          </button>
        </form>

        <p className="text-center text-sm text-slate-400">
          Dont have an account?{" "}
          <Link href="/register" className="text-emerald-400 hover:underline">
            Create account
          </Link>
        </p>
      </div>
    </main>
  );
}
