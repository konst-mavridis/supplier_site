import Link from "next/link";
import { Suspense } from "react";
import LogoutButton from "../components/logout-button";
import { requireAdmin } from "../utils/supabase/admin";

const NAV_ITEMS = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/suppliers", label: "Suppliers" },
  { href: "/admin/products", label: "Products" },
  { href: "/admin/import", label: "JSON Import" },
  { href: "/admin/reviews", label: "Match Review" },
  { href: "/admin/syncs", label: "Sync Jobs" },
  { href: "/admin/requests", label: "Link Requests" },
];

async function AuthenticatedAdminShell({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireAdmin();

  return (
    <div className="min-h-screen bg-slate-950 text-white">
      <header className="border-b border-slate-800 bg-slate-950/95 px-4 py-4 sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-6">
            <Link href="/admin" className="text-xl font-bold">
              Supplier<span className="text-emerald-400">Hub</span>
              <span className="ml-2 rounded bg-slate-800 px-2 py-0.5 font-mono text-xs font-medium text-emerald-300">
                ADMIN
              </span>
            </Link>

            <nav
              aria-label="Admin navigation"
              className="flex flex-wrap items-center gap-1 text-sm"
            >
              {NAV_ITEMS.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="rounded-lg px-3 py-1.5 text-slate-300 transition hover:bg-slate-900 hover:text-white"
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-4">
            <Link
              href="/"
              className="text-xs font-medium text-slate-400 transition hover:text-white"
            >
              Public Catalog ↗
            </Link>
            <LogoutButton />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">{children}</main>
    </div>
  );
}

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-950 p-8 text-slate-400">
          <div className="mx-auto max-w-7xl animate-pulse space-y-6">
            <div className="h-10 w-64 rounded-lg bg-slate-900" />
            <div className="h-64 rounded-xl bg-slate-900" />
          </div>
        </div>
      }
    >
      <AuthenticatedAdminShell>{children}</AuthenticatedAdminShell>
    </Suspense>
  );
}
