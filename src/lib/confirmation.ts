import crypto from "crypto";
import { supabaseAdmin } from "./supabase";

// Cart ka deterministic hash
export function hashCart(items: { dish_id: string; quantity: number }[], total: number) {
  const raw = JSON.stringify(
    items.sort((a, b) => a.dish_id.localeCompare(b.dish_id)),
  ) + "|" + total;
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
    .single();

  if (!data) return { ok: false, reason: "Confirmation id not found" };
  if (data.used) return { ok: false, reason: "Confirmation already used" };
  if (new Date(data.expires_at) < new Date())
    return { ok: false, reason: "Confirmation expired" };
  if (data.cart_hash !== hashCart(items, total))
    return { ok: false, reason: "Cart changed since preview" };

  return { ok: true, confirmation: data };
}