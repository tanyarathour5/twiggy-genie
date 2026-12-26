import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase";
import { getUserFromToken } from "@/lib/auth";
import { isAllergenSafe, isDietOk, needsReconfirm } from "@/lib/guardrails";
import { createConfirmation, validateConfirmation } from "@/lib/confirmation";

type Profile = {
  id: string;
  email: string;
  address: string;
  city: string;
  diet: string;
  allergens: string[];
  budget: number;
};

type DishRow = {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
};

type CartRow = {
  id: string;
  restaurant_id: string;
};

type CartItemRow = {
  id?: string;
  dish_id: string;
  quantity: number;
  unit_price: number;
};

type PreviewItemRow = {
  dish_id: string;
  quantity: number;
  unit_price: number;
  dishes?: { name?: string | null } | null;
};

function text(obj: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(obj) }] };
}

function errorText(obj: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(obj) }],
    isError: true,
  };
}

function sumTotal(items: CartItemRow[]) {
  return items.reduce((s, i) => s + i.unit_price * i.quantity, 0);
}

function hasBudget(user: Profile) {
  return typeof user.budget === "number" && user.budget > 0;
}

function overBudget(user: Profile, total: number) {
  return hasBudget(user) && total > user.budget;
}

function budgetError(user: Profile, total: number) {
  return errorText({
    error: `Over budget: total Rs ${total} exceeds your budget of Rs ${user.budget}.`,
    total,
    budget: user.budget,
  });
}

function buildServer(user: Profile) {
  const server = new McpServer({ name: "twiggy-mcp", version: "1.0.0" });

  // 1. search_restaurants
  server.registerTool(
    "search_restaurants",
    {
      title: "Search restaurants",
      description: "Search open restaurants by city, cuisine, rating.",
      inputSchema: {
        city: z.string().optional(),
        cuisine: z.string().optional(),
        min_rating: z.number().optional(),
      },
    },
    async ({ city, cuisine, min_rating }) => {
      let q = supabaseAdmin.from("restaurants").select("*").eq("is_open", true);
      if (city) q = q.eq("city", city);
      if (cuisine) q = q.ilike("cuisine", `%${cuisine}%`);
      if (min_rating) q = q.gte("rating", min_rating);
      const { data } = await q;
      const safe = (data || []).map((r) => ({
        id: r.id,
        name: r.name,
        cuisine: r.cuisine,
        rating: r.rating,
        city: r.city,
        price_band: r.price_band,
      }));
      return text({ restaurants: safe });
    },
  );

  // 2. get_menu — unsafe dishes are filtered out entirely
  server.registerTool(
    "get_menu",
    {
      title: "Get menu",
      description:
        "Get dishes for a restaurant, with allergen/diet flags and ETA. Dishes that break the user's diet or contain an allergen are omitted.",
      inputSchema: { restaurant_id: z.string() },
    },
    async ({ restaurant_id }) => {
      const { data } = await supabaseAdmin
        .from("dishes")
        .select("*")
        .eq("restaurant_id", restaurant_id);
      const dishes = (data || []) as DishRow[];

      const safe = dishes
        .filter((d) => isAllergenSafe(d, user) && isDietOk(d, user))
        .map((d) => ({
          id: d.id,
          name: d.name,
          veg_type: d.veg_type,
          jain_friendly: d.jain_friendly,
          spice_level: d.spice_level,
          allergens: d.allergens,
          price: d.price,
          eta_minutes: d.prep_minutes + 12,
        }));

      return text({
        restaurant_id,
        dishes: safe,
        hidden_count: dishes.length - safe.length,
      });
    },
  );

  // 3. add_to_cart
  server.registerTool(
    "add_to_cart",
    {
      title: "Add to cart",
      description:
        "Add a dish to the cart. Rejects allergens and diet violations.",
      inputSchema: {
        dish_id: z.string(),
        quantity: z.number().int().min(1).default(1),
      },
    },
    async ({ dish_id, quantity }) => {
      const { data } = await supabaseAdmin
        .from("dishes")
        .select("*")
        .eq("id", dish_id)
        .single();
      const dish = data as DishRow | null;
      if (!dish) return errorText({ error: "Dish not found" });
      if (!isAllergenSafe(dish, user))
        return errorText({ error: "Contains your allergen" });
      if (!isDietOk(dish, user))
        return errorText({ error: "Breaks your diet" });

      const { data: rest } = await supabaseAdmin
        .from("restaurants")
        .select("is_open")
        .eq("id", dish.restaurant_id)
        .single();
      if (!rest?.is_open) return errorText({ error: "Restaurant closed" });

      const { data: existing } = await supabaseAdmin
        .from("carts")
        .select("*")
        .eq("user_id", user.id);
      const carts = (existing || []) as CartRow[];
      let cart: CartRow | null =
        carts.find((c) => c.restaurant_id === dish.restaurant_id) || null;

      for (const c of carts) {
        if (c.restaurant_id !== dish.restaurant_id) {
          await supabaseAdmin
            .from("cart_items")
            .delete()
            .eq("cart_id", c.id);
          await supabaseAdmin.from("carts").delete().eq("id", c.id);
        }
      }

      if (!cart) {
        const { data: nc } = await supabaseAdmin
          .from("carts")
          .insert({ user_id: user.id, restaurant_id: dish.restaurant_id })
          .select()
          .single();
        cart = nc as CartRow | null;
      }
      if (!cart) return errorText({ error: "Could not create cart" });

      const { data: currentData } = await supabaseAdmin
        .from("cart_items")
        .select("*")
        .eq("cart_id", cart.id);
      const current = (currentData || []) as CartItemRow[];

      const newTotal = sumTotal(current) + dish.price * quantity;
      if (overBudget(user, newTotal)) return budgetError(user, newTotal);

      const same = current.find((i) => i.dish_id === dish_id);
      if (same && same.id) {
        await supabaseAdmin
          .from("cart_items")
          .update({ quantity: same.quantity + quantity })
          .eq("id", same.id);
      } else {
        await supabaseAdmin.from("cart_items").insert({
          cart_id: cart.id,
          dish_id,
          quantity,
          unit_price: dish.price,
        });
      }
      return text({
        ok: true,
        message: `Added ${quantity} x ${dish.name}`,
        cart_total: newTotal,
      });
    },
  );

  // 4. view_cart
  server.registerTool(
    "view_cart",
    {
      title: "View cart",
      description: "Show current cart and total.",
      inputSchema: {},
    },
    async () => {
      const { data: cart } = await supabaseAdmin
        .from("carts")
        .select("*")
        .eq("user_id", user.id)
        .limit(1)
        .maybeSingle();
      if (!cart) return text({ items: [], total: 0 });
      const { data } = await supabaseAdmin
        .from("cart_items")
        .select("*, dishes(name, price)")
        .eq("cart_id", cart.id);
      const items = (data || []) as CartItemRow[];
      return text({ items, total: sumTotal(items) });
    },
  );

  // 5. preview_order
  server.registerTool(
    "preview_order",
    {
      title: "Preview order",
      description:
        "Preview cart and get a confirmation id. Show the returned items, quantities, total and delivery address to the user. Do NOT call place_order in this turn. Wait for the user's explicit yes in the next message.",
      inputSchema: {},
    },
    async () => {
      const { data: cart } = await supabaseAdmin
        .from("carts")
        .select("*")
        .eq("user_id", user.id)
        .limit(1)
        .maybeSingle();
      if (!cart) return errorText({ error: "Cart empty" });

      const { data } = await supabaseAdmin
        .from("cart_items")
        .select("*, dishes(name, price)")
        .eq("cart_id", cart.id);

      const rows = (data || []) as PreviewItemRow[];

      const items = rows.map((i) => ({
        dish_id: i.dish_id,
        name: i.dishes?.name ?? "Dish",
        quantity: i.quantity,
        unit_price: i.unit_price,
        line_total: i.unit_price * i.quantity,
      }));

      if (items.length === 0) return errorText({ error: "Cart empty" });

      const total = items.reduce((s, i) => s + i.line_total, 0);
      if (overBudget(user, total)) return budgetError(user, total);

      const cid = await createConfirmation(
        user.id,
        items.map((i) => ({ dish_id: i.dish_id, quantity: i.quantity })),
        total,
      );

      return text({
        confirmation_id: cid,
        items,
        total,
        delivery_address: user.address,
        needs_reconfirm: needsReconfirm(total),
        message: needsReconfirm(total)
          ? `Total Rs ${total} is above Rs 2000. Please confirm again.`
          : `Total Rs ${total}. Reply yes to place the order.`,
      });
    },
  );

  // 6. place_order
  server.registerTool(
    "place_order",
    {
      title: "Place order",
      description:
        "Place order. Call ONLY after preview_order was shown to the user in the previous turn and the user replied with an explicit yes. Never call this immediately after preview_order, and never on a first request like 'place my order'. Above Rs 2000, pass reconfirm=true only after the user confirms again.",
      inputSchema: {
        confirmation_id: z.string(),
        reconfirm: z.boolean().optional(),
      },
    },
    async ({ confirmation_id, reconfirm }) => {
      const { data: cart } = await supabaseAdmin
        .from("carts")
        .select("*")
        .eq("user_id", user.id)
        .limit(1)
        .maybeSingle();
      if (!cart) return errorText({ error: "Cart empty" });

      const { data } = await supabaseAdmin
        .from("cart_items")
        .select("*")
        .eq("cart_id", cart.id);
      const items = (data || []) as CartItemRow[];
      if (items.length === 0) return errorText({ error: "Cart empty" });

      const total = sumTotal(items);
      if (overBudget(user, total)) return budgetError(user, total);

      const { data: restaurant } = await supabaseAdmin
        .from("restaurants")
        .select("id, name, is_open")
        .eq("id", cart.restaurant_id)
        .single();

      if (!restaurant) return errorText({ error: "Restaurant not found" });
      if (!restaurant.is_open) {
        return errorText({
          error: `${restaurant.name} is closed right now. Order cannot be placed.`,
        });
      }

      const dishIds = items.map((i) => i.dish_id);
      const { data: dishData } = await supabaseAdmin
        .from("dishes")
        .select("*")
        .in("id", dishIds);
      const dishes = (dishData || []) as DishRow[];
      const dishById = new Map(dishes.map((d) => [d.id, d]));

      for (const item of items) {
        const dish = dishById.get(item.dish_id);
        if (!dish) {
          return errorText({
            error: `Dish ${item.dish_id} no longer exists`,
          });
        }
        if (!isAllergenSafe(dish, user)) {
          return errorText({
            error: `${dish.name} contains one of your allergens. Remove it before ordering.`,
          });
        }
        if (!isDietOk(dish, user)) {
          return errorText({
            error: `${dish.name} does not match your diet. Remove it before ordering.`,
          });
        }
      }

      if (needsReconfirm(total) && reconfirm !== true) {
        return errorText({
          error: `Total Rs ${total} is above Rs 2000. Please confirm again, then call place_order with reconfirm=true.`,
          needs_reconfirm: true,
          total,
        });
      }

      const check = await validateConfirmation(
        confirmation_id,
        user.id,
        items.map((i) => ({ dish_id: i.dish_id, quantity: i.quantity })),
        total,
      );
      if (!check.ok) return errorText({ error: check.reason });

      const { data: order } = await supabaseAdmin
        .from("orders")
        .insert({
          user_id: user.id,
          restaurant_id: cart.restaurant_id,
          total,
          status: "PLACED",
          delivery_address: user.address,
          confirmation_id,
        })
        .select()
        .single();
      if (!order) return errorText({ error: "Order failed" });

      await supabaseAdmin.from("order_items").insert(
        items.map((i) => ({
          order_id: order.id,
          dish_id: i.dish_id,
          quantity: i.quantity,
          unit_price: i.unit_price,
        })),
      );

      await supabaseAdmin
        .from("confirmations")
        .update({ used: true })
        .eq("id", confirmation_id);

      await supabaseAdmin.from("cart_items").delete().eq("cart_id", cart.id);
      await supabaseAdmin.from("carts").delete().eq("id", cart.id);

      return text({
        ok: true,
        order_id: order.id,
        total,
        status: "PLACED",
      });
    },
  );

  // 7. track_order
  server.registerTool(
    "track_order",
    {
      title: "Track order",
      description: "Get status of an order.",
      inputSchema: { order_id: z.string() },
    },
    async ({ order_id }) => {
      const { data: order } = await supabaseAdmin
        .from("orders")
        .select("*")
        .eq("id", order_id)
        .eq("user_id", user.id)
        .single();
      if (!order) return errorText({ error: "Order not found" });
      return text({ order_id, status: order.status, total: order.total });
    },
  );

  // 8. cancel_order
  server.registerTool(
    "cancel_order",
    {
      title: "Cancel order",
      description: "Cancel an order if still PLACED or ACCEPTED.",
      inputSchema: { order_id: z.string() },
    },
    async ({ order_id }) => {
      const { data: order } = await supabaseAdmin
        .from("orders")
        .select("*")
        .eq("id", order_id)
        .eq("user_id", user.id)
        .single();
      if (!order) return errorText({ error: "Order not found" });
      if (!["PLACED", "ACCEPTED"].includes(order.status))
        return errorText({ error: "Order can no longer be cancelled" });
      await supabaseAdmin
        .from("orders")
        .update({ status: "CANCELLED" })
        .eq("id", order_id);
      return text({ ok: true, status: "CANCELLED" });
    },
  );

  return server;
}

async function handler(req: Request) {
  const url = new URL(req.url);
  const qToken = url.searchParams.get("token");
  const authHeader =
    req.headers.get("authorization") ?? (qToken ? `Bearer ${qToken}` : null);

  const user = (await getUserFromToken(authHeader)) as Profile | null;
  if (!user)
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
    });

  const server = buildServer(user);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}

export { handler as GET, handler as POST, handler as DELETE };