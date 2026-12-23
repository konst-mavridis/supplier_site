
import { register } from "./actions";
import Link from "next/link";
import { Suspense } from "react";

async function RegisterMessages({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; message?: string }>;
}) {
  const params = await searchParams;

  return (
    <>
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

export default function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; message?: string }>;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 text-white">
      <div className="w-full max-w-md space-y-8 rounded-2xl border border-slate-800 bg-slate-900 p-8">
        <div className="text-center">
          <h1 className="text-3xl font-bold">
            Supplier<span className="text-emerald-400">Hub</span>
          </h1>
          <p className="mt-3 text-slate-400">Create your account</p>
        </div>

        <Suspense fallback={null}>
          <RegisterMessages searchParams={searchParams} />
        </Suspense>

        <form action={register} className="space-y-5">
          <div>
            <label htmlFor="display_name" className="mb-2 block text-sm">
              Full name
            </label>
            <input
              id="display_name"
              name="display_name"
              required
              maxLength={100}
              autoComplete="name"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-3 outline-none focus:border-emerald-500"
              placeholder="Your name"
            />
          </div>

          <div>
            <label htmlFor="email" className="mb-2 block text-sm">
              Email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              required
              autoComplete="email"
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
              required
              minLength={8}
              autoComplete="new-password"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-3 outline-none focus:border-emerald-500"
              placeholder="At least 8 characters"
            />
          </div>

          <button
            type="submit"
            className="w-full rounded-lg bg-emerald-500 py-3 font-semibold text-slate-950 hover:bg-emerald-400"
          >
            Create account
          </button>
        </form>

        <p className="text-center text-sm text-slate-400">
          Already have an account?{" "}
          <Link href="/login" className="text-emerald-400 hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
