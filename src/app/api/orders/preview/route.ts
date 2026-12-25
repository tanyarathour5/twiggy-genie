import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { getUserFromToken } from "@/lib/auth";
import { createConfirmation } from "@/lib/confirmation";
import { needsReconfirm } from "@/lib/guardrails";

export async function POST(req: NextRequest) {
  const user = await getUserFromToken(req.headers.get("authorization"));
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: cart } = await supabaseAdmin
    .from("carts").select("*").eq("user_id", user.id).maybeSingle();
  if (!cart) return NextResponse.json({ error: "Cart empty" }, { status: 400 });

  const { data: items } = await supabaseAdmin
    .from("cart_items").select("*").eq("cart_id", cart.id);

  const total = (items || []).reduce((s, i) => s + i.unit_price * i.quantity, 0);

  const confirmationId = await createConfirmation(
    user.id,
    (items || []).map((i) => ({ dish_id: i.dish_id, quantity: i.quantity })),
    total,
  );

  return NextResponse.json({
    confirmation_id: confirmationId,
    total,
    item_count: items?.length || 0,
    needs_reconfirm: needsReconfirm(total), // ₹2000 se upar
    expires_in_seconds: 600,
  });
}