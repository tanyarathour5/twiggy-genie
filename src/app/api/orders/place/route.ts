import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { getUserFromToken } from "@/lib/auth";
import { validateConfirmation } from "@/lib/confirmation";

export async function POST(req: NextRequest) {
  const user = await getUserFromToken(req.headers.get("authorization"));
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { confirmation_id } = await req.json();
  if (!confirmation_id)
    return NextResponse.json({ error: "confirmation_id required" }, { status: 400 });

  const { data: cart } = await supabaseAdmin
    .from("carts").select("*").eq("user_id", user.id).maybeSingle();
  if (!cart) return NextResponse.json({ error: "Cart empty" }, { status: 400 });

  const { data: items } = await supabaseAdmin
    .from("cart_items").select("*").eq("cart_id", cart.id);
  const total = (items || []).reduce((s, i) => s + i.unit_price * i.quantity, 0);

  // Confirmation validate karo - yahi safety gate hai
  const check = await validateConfirmation(
    confirmation_id,
    user.id,
    (items || []).map((i) => ({ dish_id: i.dish_id, quantity: i.quantity })),
    total,
  );
  if (!check.ok)
    return NextResponse.json({ error: check.reason }, { status: 400 });

  // Order banao
  const { data: order } = await supabaseAdmin
    .from("orders")
    .insert({
      user_id: user.id, restaurant_id: cart.restaurant_id,
      total, status: "PLACED", delivery_address: user.address,
      confirmation_id,
    })
    .select().single();

  // Order items copy karo
  await supabaseAdmin.from("order_items").insert(
    (items || []).map((i) => ({
      order_id: order.id, dish_id: i.dish_id,
      quantity: i.quantity, unit_price: i.unit_price,
    })),
  );

  // Confirmation used mark karo (dobara use na ho)
  await supabaseAdmin.from("confirmations")
    .update({ used: true }).eq("id", confirmation_id);

  // Cart clear karo
  await supabaseAdmin.from("cart_items").delete().eq("cart_id", cart.id);
  await supabaseAdmin.from("carts").delete().eq("id", cart.id);

  return NextResponse.json({ ok: true, order });
}