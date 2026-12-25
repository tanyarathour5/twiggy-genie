import { supabaseAdmin } from "./supabase";

export async function getUserFromToken(authHeader: string | null) {
  if (!authHeader?.startsWith("Bearer ")) return null;
  try {
    const decoded = JSON.parse(
      Buffer.from(authHeader.slice(7), "base64url").toString(),
    );
    if (decoded.exp < Date.now()) return null;

    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("*")
      .eq("id", decoded.userId)
      .single();
    return profile;
  } catch {
    return null;
  }
}