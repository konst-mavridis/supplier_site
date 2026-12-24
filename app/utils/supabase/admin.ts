import "server-only";

import { io } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "./server";

export async function requireAdmin() {
  // Exclude third-party Supabase SSR Date.now() JWT expiry checks from
  // Next.js 16 Partial Prefetching runtime prerenders (see next/cache `io()`).
  await io();
  const supabase = createClient(await cookies());

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    redirect("/login");
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (profileError || profile?.role !== "admin") {
    redirect("/");
  }

  return { supabase, user };
}
