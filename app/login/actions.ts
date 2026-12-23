
"use server";

import { redirect } from "next/navigation";
import { createClient } from "../utils/supabase/server";
import { cookies } from "next/headers";

export async function login(formData: FormData) {
  const supabase = await createClient(await cookies());

  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const rawNext = String(formData.get("next") ?? "").trim();

  if (!email || !password) {
    redirect("/login?error=Please%20fill%20in%20all%20fields");
  }

  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error || !data.user) {
    redirect("/login?error=Invalid%20email%20or%20password");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", data.user.id)
    .single();

  const isAdmin = profile?.role === "admin";
  const isSafeRelative =
    rawNext.startsWith("/") &&
    !rawNext.startsWith("//") &&
    !rawNext.startsWith("/\\") &&
    !/[\r\n]/.test(rawNext);

  if (isSafeRelative && (!rawNext.startsWith("/admin") || isAdmin)) {
    redirect(rawNext);
  }

  redirect(isAdmin ? "/admin" : "/");
}
