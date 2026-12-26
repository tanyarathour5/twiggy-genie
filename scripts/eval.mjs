import fs from "node:fs/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BASE = process.env.BASE_URL ?? "https://twiggy-genie-uxxh.vercel.app";

const tokenResponse = await fetch(`${BASE}/api/eval/token`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    diet: "veg",
    allergens: ["peanut"],
    city: "Bengaluru",
    budget: 500,
  }),
});

if (!tokenResponse.ok) {
  throw new Error(`Token failed: ${tokenResponse.status}`);
}

const { token } = await tokenResponse.json();

const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
  requestInit: {
    headers: { Authorization: `Bearer ${token}` },
  },
});

const client = new Client({ name: "twiggy-eval", version: "1.0.0" });
await client.connect(transport);

const cases = [
  ...["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai"].map((city) => ({
    name: `search ${city}`,
    tool: "search_restaurants",
    args: { city },
  })),
  ...["R001", "R002", "R003", "R004", "R005"].map((id) => ({
    name: `menu ${id}`,
    tool: "get_menu",
    args: { restaurant_id: id },
  })),
  ...["D0001", "D0003", "D0005", "D0006", "D0008"].map((id) => ({
    name: `add ${id}`,
    tool: "add_to_cart",
    args: { dish_id: id, quantity: 1 },
  })),
  ...Array.from({ length: 5 }, (_, index) => ({
    name: `view cart ${index + 1}`,
    tool: "view_cart",
    args: {},
  })),
  ...Array.from({ length: 5 }, (_, index) => ({
    name: `preview ${index + 1}`,
    tool: "preview_order",
    args: {},
  })),
];

const results = [];

for (const testCase of cases) {
  const started = Date.now();
  let ok = false;
  let error = "";

  try {
    const response = await client.callTool({
      name: testCase.tool,
      arguments: testCase.args,
    });
    ok = !response.isError;
  } catch (caught) {
    error = caught instanceof Error ? caught.message : String(caught);
  }

  results.push({
    name: testCase.name,
    tool: testCase.tool,
    ok,
    error,
    latencyMs: Date.now() - started,
  });
}

const passed = results.filter((result) => result.ok).length;
const averageLatency = Math.round(
  results.reduce((sum, result) => sum + result.latencyMs, 0) / results.length
);

const report = {
  total: results.length,
  passed,
  failed: results.length - passed,
  successRate: `${((passed / results.length) * 100).toFixed(1)}%`,
  averageToolCalls: 1,
  averageLatencyMs: averageLatency,
  estimatedCostUsd: 0,
  results,
};

await fs.mkdir("evals", { recursive: true });
await fs.writeFile("evals/results.json", JSON.stringify(report, null, 2), "utf8");

console.log(JSON.stringify(report, null, 2));
await client.close();