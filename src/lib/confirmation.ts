import crypto from "crypto";
import { supabaseAdmin } from "./supabase";

// Cart ka deterministic hash
export function hashCart(items: { dish_id: string; quantity: number }[], total: number) {
  const sorted = [...items].sort((a, b) => a.dish_id.localeCompare(b.dish_id));
  const raw = JSON.stringify(sorted) + "|" + total;
  return crypto
    .createHmac("sha256", process.env.CONFIRMATION_SECRET!)
    .update(raw)
    .digest("hex");
}

export async function createConfirmation(
  userId: string,
  items: { dish_id: string; quantity: number }[],
  total: number,
) {
  const cartHash = hashCart(items, total);
  const { data, error } = await supabaseAdmin
    .from("confirmations")
    .insert({
      user_id: userId,
      cart_hash: cartHash,
      total,
      used: false,
      expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(), // 10 min
    })
    .select()
    .single();
  if (error) throw error;
  return data.id;
}

export async function validateConfirmation(
  confirmationId: string,
  userId: string,
  items: { dish_id: string; quantity: number }[],
  total: number,
) {
  const { data } = await supabaseAdmin
    .from("confirmations")
    .select("*")
    .eq("id", confirmationId)
    .eq("user_id", userId)
    .maybeSingle();

  if (!data) return { ok: false as const, reason: "Confirmation id not found" };
  if (data.used) return { ok: false as const, reason: "Confirmation already used" };
  if (new Date(data.expires_at) < new Date())
    return { ok: false as const, reason: "Confirmation expired" };
  if (data.cart_hash !== hashCart(items, total))
    return { ok: false as const, reason: "Cart changed since preview" };
  return { ok: true as const, confirmation: data };
}

export async function claimConfirmation(confirmationId: string, userId: string) {
  const { data } = await supabaseAdmin
    .from("confirmations")
    .update({ used: true })
    .eq("id", confirmationId)
    .eq("user_id", userId)
    .eq("used", false)
    .select()
    .maybeSingle();
  return !!data;
}

export async function releaseConfirmation(confirmationId: string) {
  await supabaseAdmin
    .from("confirmations")
    .update({ used: false })
    .eq("id", confirmationId);
}