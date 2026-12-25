import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { getUserFromToken } from "@/lib/auth";
import { isAllergenSafe, isDietOk } from "@/lib/guardrails";

// Add to cart
export async function POST(req: NextRequest) {
  const user = await getUserFromToken(req.headers.get("authorization"));
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { dish_id, quantity = 1 } = await req.json();

  const { data: dish } = await supabaseAdmin
    .from("dishes").select("*").eq("id", dish_id).single();
  if (!dish) return NextResponse.json({ error: "Dish not found" }, { status: 404 });

  // GUARDRAILS - code mein, prompt mein nahi
  if (!isAllergenSafe(dish, user))
    return NextResponse.json({ error: "Dish contains your allergen" }, { status: 400 });
  if (!isDietOk(dish, user))
    return NextResponse.json({ error: "Dish breaks your diet" }, { status: 400 });

  // Restaurant open hai?
  const { data: rest } = await supabaseAdmin
    .from("restaurants").select("is_open").eq("id", dish.restaurant_id).single();
  if (!rest?.is_open)
    return NextResponse.json({ error: "Restaurant is closed" }, { status: 400 });

  // Cart lo ya banao
  let { data: cart } = await supabaseAdmin
    .from("carts").select("*").eq("user_id", user.id)
    .eq("restaurant_id", dish.restaurant_id).maybeSingle();

  if (!cart) {
    const { data: newCart } = await supabaseAdmin
      .from("carts").insert({ user_id: user.id, restaurant_id: dish.restaurant_id })
      .select().single();
    cart = newCart;
  }

  await supabaseAdmin.from("cart_items").insert({
    cart_id: cart.id, dish_id, quantity, unit_price: dish.price,
  });

  return NextResponse.json({ ok: true, cart_id: cart.id });
}

// View cart
export async function GET(req: NextRequest) {
  const user = await getUserFromToken(req.headers.get("authorization"));
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: cart } = await supabaseAdmin
    .from("carts").select("*").eq("user_id", user.id).maybeSingle();
  if (!cart) return NextResponse.json({ items: [], total: 0 });

  const { data: items } = await supabaseAdmin
    .from("cart_items")
    .select("*, dishes(name, price)")
    .eq("cart_id", cart.id);

  const total = (items || []).reduce((s, i) => s + i.unit_price * i.quantity, 0);
  return NextResponse.json({ items, total });
}