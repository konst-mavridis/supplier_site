"use server";

import { cookies } from "next/headers";
import { createClient } from "../utils/supabase/server";
import { redirect } from "next/navigation";

export async function logout() {
  const supabase = await createClient(await cookies());

  await supabase.auth.signOut();

  redirect("/login");
}