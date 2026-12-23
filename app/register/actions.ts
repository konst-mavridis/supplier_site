
"use server";

import { redirect } from "next/navigation";
import { createClient } from "../utils/supabase/server";
import { cookies } from "next/headers";

export async function register(formData: FormData) {
  const supabase = await createClient(await cookies());

  const displayName = String(formData.get("display_name") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  if (!displayName || !email || password.length < 8) {
    redirect("/register?error=Please%20check%20your%20details");
  }

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: {
        display_name: displayName,
      },
      emailRedirectTo: `${process.env.NEXT_PUBLIC_SITE_URL}/auth/callback`,
    },
  });

  if (error) {
    redirect("/register?error=Could%20not%20create%20account");
  }

  if (data.session) {
    redirect("/");
  }

  redirect("/login?message=Check%20your%20email%20to%20confirm%20your%20account");
}
