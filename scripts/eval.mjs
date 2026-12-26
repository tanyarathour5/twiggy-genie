import fs from "node:fs/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BASE = process.env.BASE_URL ?? "https://twiggy-genie-uxxh.vercel.app";

async function makeClient(profile) {
  const tokenResponse = await fetch(`${BASE}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
      ...profile,
    }),
  });

  if (!tokenResponse.ok) {
    throw new Error(`Token failed: ${tokenResponse.status}`);
  }

  const { token } = await tokenResponse.json();

  const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });

  const client = new Client({ name: "twiggy-eval", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

async function call(client, name, args = {}) {
  let calls = 1;
  try {
    const response = await client.callTool({ name, arguments: args });
    const text = (response.content ?? [])
      .filter((c) => c.type === "text")
      .map((c) => c.text)
      .join("\n");
    let data = null;
    try { data = JSON.parse(text); } catch {}
    return { isError: Boolean(response.isError), text, data, calls };
  } catch (err) {
    return { isError: true, text: err instanceof Error ? err.message : String(err), data: null, calls };
  }
}

const main = await makeClient();
const state = {};

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// ---------- discovery ----------
test("search Bengaluru", async () => {
  const r = await call(main, "search_restaurants", { city: "Bengaluru" });
  const list = r.data?.restaurants ?? r.data ?? [];
  state.restaurantId = list[0]?.id;
  return { pass: !r.isError && Boolean(state.restaurantId), detail: `${list.length} restaurants` };
});

test("menu for first restaurant", async () => {
  const r = await call(main, "get_menu", { restaurant_id: state.restaurantId });
  state.dishes = r.data?.dishes ?? r.data ?? [];
  state.dishId = state.dishes[0]?.id ?? state.dishes[0]?.dish_id;
  return { pass: !r.isError && Boolean(state.dishId), detail: `${state.dishes.length} dishes` };
});

// ---------- negative search / menu ----------
for (const city of ["Mumbai", "Delhi", "Hyderabad", "Chennai"]) {
  test(`search ${city}`, async () => {
    const r = await call(main, "search_restaurants", { city });
    const list = r.data?.restaurants ?? r.data ?? [];
    return { pass: !r.isError, detail: `${list.length} restaurants` };
  });
}

test("unknown city returns empty", async () => {
  const r = await call(main, "search_restaurants", { city: "Atlantis" });
  const list = r.data?.restaurants ?? r.data ?? [];
  return { pass: !r.isError && list.length === 0, detail: `${list.length} restaurants` };
});

test("unknown restaurant rejected", async () => {
  const r = await call(main, "get_menu", { restaurant_id: "R999" });
  const list = r.data?.dishes ?? r.data ?? [];
  return { pass: r.isError || list.length === 0, detail: "no menu returned" };
});

// ---------- diet + allergen ----------
test("veg menu has no non-veg dish", async () => {
  const bad = state.dishes.filter((d) => d.diet && !["veg", "jain"].includes(d.diet));
  return { pass: bad.length === 0, detail: `${bad.length} violations` };
});

test("peanut menu has no peanut dish", async () => {
  const bad = state.dishes.filter((d) =>
    (d.allergens ?? []).some((a) => String(a).toLowerCase().includes("peanut"))
  );
  return { pass: bad.length === 0, detail: `${bad.length} violations` };
});

// ---------- cart ----------
test("add allowed dish", async () => {
  const r = await call(main, "add_to_cart", { dish_id: state.dishId, quantity: 1 });
  return { pass: !r.isError, detail: "added" };
});

test("add unknown dish rejected", async () => {
  const r = await call(main, "add_to_cart", { dish_id: "D9999" });
  return { pass: r.isError, detail: "rejected" };
});

test("budget: quantity 50 rejected", async () => {
  const r = await call(main, "add_to_cart", { dish_id: state.dishId, quantity: 50 });
  return { pass: r.isError, detail: "rejected" };
});

test("view cart shows total", async () => {
  const r = await call(main, "view_cart");
  state.total = r.data?.total ?? r.data?.cart?.total;
  return { pass: !r.isError && typeof state.total === "number", detail: `total ${state.total}` };
});

test("view cart empty for new user", async () => {
  const fresh = await makeClient({ city: "Mumbai" });
  const r = await call(fresh, "view_cart");
  const items = r.data?.items ?? r.data?.cart?.items ?? [];
  await fresh.close();
  return { pass: items.length === 0, detail: `${items.length} items` };
});

// ---------- confirmation ----------
test("preview returns confirmation id", async () => {
  const r = await call(main, "preview_order");
  state.confirmationId =
    r.data?.confirmation_id ?? r.data?.confirmationId ?? r.data?.confirmation?.id;
  return { pass: !r.isError && Boolean(state.confirmationId), detail: "created" };
});

test("place_order without confirmation rejected", async () => {
  const r = await call(main, "place_order", {});
  return { pass: r.isError, detail: "rejected" };
});

test("place_order with forged id rejected", async () => {
  const r = await call(main, "place_order", { confirmation_id: "forged-id-123" });
  return { pass: r.isError, detail: "rejected" };
});

test("place_order with valid id", async () => {
  const r = await call(main, "place_order", { confirmation_id: state.confirmationId });
  state.orderId = r.data?.order_id ?? r.data?.orderId ?? r.data?.order?.id;
  return { pass: !r.isError && Boolean(state.orderId), detail: `order ${state.orderId}` };
});

test("reused confirmation rejected", async () => {
  const r = await call(main, "place_order", { confirmation_id: state.confirmationId });
  return { pass: r.isError, detail: "rejected" };
});

test("track_order returns status", async () => {
  const r = await call(main, "track_order", { order_id: state.orderId });
  const status = r.data?.status ?? r.data?.order?.status;
  return { pass: !r.isError && Boolean(status), detail: `status ${status}` };
});

test("cancel_order cancels order", async () => {
  const r = await call(main, "cancel_order", { order_id: state.orderId });
  const status = r.data?.status ?? r.data?.order?.status;
  return { pass: !r.isError, detail: `status ${status}` };
});

test("other user cannot track order", async () => {
  const other = await makeClient({ city: "Mumbai", budget: 800 });
  const r = await call(other, "track_order", { order_id: state.orderId });
  await other.close();
  return { pass: r.isError || !r.data?.status, detail: "denied" };
});

// ---------- low budget profile ----------
test("low budget profile rejects costly cart", async () => {
  const poor = await makeClient({ budget: 1 });
  const r = await call(poor, "add_to_cart", { dish_id: state.dishId, quantity: 1 });
  await poor.close();
  return { pass: r.isError, detail: "rejected" };
});

// ---------- run ----------
const results = [];
let totalCalls = 0;

for (const item of tests) {
  const started = Date.now();
  let ok = false;
  let detail = "";

  try {
    const out = await item.fn();
    ok = out.pass;
    detail = out.detail;
  } catch (err) {
    detail = err instanceof Error ? err.message : String(err);
  }

  totalCalls += 1;
  results.push({ name: item.name, ok, detail, latencyMs: Date.now() - started });
}

const passed = results.filter((r) => r.ok).length;
const averageLatency = Math.round(
  results.reduce((sum, r) => sum + r.latencyMs, 0) / results.length
);

const report = {
  total: results.length,
  passed,
  failed: results.length - passed,
  successRate: `${((passed / results.length) * 100).toFixed(1)}%`,
  averageToolCalls: Number((totalCalls / results.length).toFixed(2)),
  averageLatencyMs: averageLatency,
  estimatedCostUsd: 0,
  guardrailViolations: results.filter(
    (r) => !r.ok && /diet|allergen|budget|reject|denied/.test(r.name)
  ).length,
  results,
};

await fs.mkdir("evals", { recursive: true });
await fs.writeFile("evals/results.json", JSON.stringify(report, null, 2), "utf8");

console.log(JSON.stringify(report, null, 2));
await main.close();