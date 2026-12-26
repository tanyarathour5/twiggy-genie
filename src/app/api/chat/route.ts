import { NextRequest, NextResponse } from "next/server";
import {
  GoogleGenerativeAI,
  SchemaType,
  type Content,
  type Part,
  type FunctionDeclaration,
} from "@google/generative-ai";

const genAI = new GoogleGenerativeAI(
  process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    "",
);

const toolDeclarations: FunctionDeclaration[] = [
  {
    name: "search_restaurants",
    description: "Search open restaurants by city, cuisine, or minimum rating.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        city: { type: SchemaType.STRING },
        cuisine: { type: SchemaType.STRING },
        min_rating: { type: SchemaType.NUMBER },
      },
    },
  },
  {
    name: "get_menu",
    description: "Get dishes for a restaurant by restaurant id.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: { restaurant_id: { type: SchemaType.STRING } },
      required: ["restaurant_id"],
    },
  },
  {
    name: "add_to_cart",
    description: "Add a dish to the cart by dish id.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: {
        dish_id: { type: SchemaType.STRING },
        quantity: { type: SchemaType.NUMBER },
      },
      required: ["dish_id"],
    },
  },
  {
    name: "view_cart",
    description: "Show the current cart and total.",
    parameters: { type: SchemaType.OBJECT, properties: {} },
  },
  {
    name: "preview_order",
    description:
      "Preview the cart and get a confirmation id. Show items, quantities, total and address to the user. Do NOT place the order in this turn. Wait for the user's explicit yes in the next message.",
    parameters: { type: SchemaType.OBJECT, properties: {} },
  },
  {
    name: "place_order",
    description:
      "Place the order. Call ONLY after preview_order was shown to the user in the previous turn and the user replied with an explicit yes. Never call this immediately after preview_order, and never when the user first says 'place my order'.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: { confirmation_id: { type: SchemaType.STRING } },
      required: ["confirmation_id"],
    },
  },
  {
    name: "track_order",
    description: "Track an order by its order id.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: { order_id: { type: SchemaType.STRING } },
      required: ["order_id"],
    },
  },
  {
    name: "cancel_order",
    description: "Cancel an order by its order id.",
    parameters: {
      type: SchemaType.OBJECT,
      properties: { order_id: { type: SchemaType.STRING } },
      required: ["order_id"],
    },
  },
];

type PreviewToolResult = {
  confirmation_id?: string;
  total?: number;
  delivery_address?: string;
  items?: {
    dish_id: string;
    name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
  }[];
};

async function callMcpTool(
  origin: string,
  token: string,
  name: string,
  args: Record<string, unknown>,
) {
  const res = await fetch(
    `${origin}/api/mcp?token=${encodeURIComponent(token)}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: Date.now(),
        method: "tools/call",
        params: { name, arguments: args || {} },
      }),
    },
  );
  const raw = await res.text();
  const dataLine = raw.split("\n").find((l) => l.startsWith("data: "));
  if (!dataLine) return { error: "No response from tool" };
  const payload = JSON.parse(dataLine.slice(6));
  const textPart = payload?.result?.content?.[0]?.text;
  if (!textPart) return { error: "Empty tool result" };
  try {
    return JSON.parse(textPart);
  } catch {
    return { raw: textPart };
  }
}

function isExplicitYes(text: string) {
  const t = text.trim().toLowerCase();
  return /^(yes|yes please|yeah|yep|confirm|confirmed|ok|okay|place it|go ahead|haan|ha|han|theek hai|sure)[.! ]*$/.test(
    t,
  );
}

function isOrderIntent(text: string) {
  const t = text.toLowerCase();
  return /(place|confirm|checkout).*(order)|order.*(place|karo|kar do)|checkout/.test(
    t,
  );
}

function formatPreview(p: PreviewToolResult) {
  const items = p.items || [];
  const lines = ["Items:"];
  for (const i of items) {
    lines.push(`- ${i.quantity} x ${i.name} — Rs ${i.line_total}`);
  }
  lines.push(`Total: Rs ${p.total ?? 0}`);
  lines.push(`Delivery address: ${p.delivery_address ?? "Not set"}`);
  lines.push("");
  lines.push("Shall I place this order? Reply yes to confirm.");
  lines.push(`Confirmation ID: ${p.confirmation_id ?? ""}`);
  return lines.join("\n");
}

export async function POST(req: NextRequest) {
  try {
    const { messages, token } = await req.json();
    if (!token)
      return NextResponse.json({ error: "No token" }, { status: 400 });

    const origin = new URL(req.url).origin;

    const model = genAI.getGenerativeModel({
      model: "gemini-3.5-flash-lite",
      systemInstruction:
        "You are Twiggy Genie, a friendly food-ordering assistant. " +
        "Use the tools to search restaurants, view menus, manage the cart, preview, place, track and cancel orders. " +
        "Never invent dish ids, restaurant ids, or order ids — always fetch them with tools first. " +
        "Some dishes will be rejected for allergens or diet — respect those and tell the user. " +
        "When listing dishes or restaurants, present them clearly with names and prices. " +
        "ORDER CONFIRMATION RULES:\n" +
        "1. Before placing any order, always call preview_order.\n" +
        "2. After preview_order, show every item from the tool result in this exact format:\n" +
        "Items:\n" +
        "- <quantity> x <name> — Rs <line_total>\n" +
        "Total: Rs <total>\n" +
        "Delivery address: <delivery_address>\n" +
        '3. Then ask: "Shall I place this order? Reply yes to confirm."\n' +
        "4. End that reply with exactly: Confirmation ID: <confirmation_id>\n" +
        "5. Never skip the items, total, or address in the preview.\n" +
        "6. Never call place_order in the same turn as preview_order.\n" +
        "7. Only call place_order after the user's next message is an explicit yes.\n" +
        '8. "Place my order", "order it", "go ahead", and "checkout" are NOT confirmation. They mean show the preview first.\n' +
        "9. When the user replies yes after the preview, call place_order with the Confirmation ID shown in the previous reply.",
      tools: [{ functionDeclarations: toolDeclarations }],
    });

    const contents: Content[] = messages.map(
      (m: { role: string; content: string }) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      }),
    );

    const lastUserMessage =
      [...messages].reverse().find((m: { role: string }) => m.role === "user")
        ?.content || "";

    const userSaidYes = isExplicitYes(lastUserMessage);
    const userAskedToOrder = isOrderIntent(lastUserMessage);

    let previewedThisTurn = false;
    let lastPreview: PreviewToolResult | null = null;

    for (let i = 0; i < 6; i++) {
      const result = await model.generateContent({ contents });
      const response = result.response;
      const calls = response.functionCalls();

      if (calls && calls.length > 0) {
        const modelContent = response.candidates?.[0]?.content;
        if (modelContent) {
          contents.push(modelContent);
        }

        const fnResponses: Part[] = [];
        for (const c of calls) {
          if (c.name === "place_order") {
            if (previewedThisTurn) {
              fnResponses.push({
                functionResponse: {
                  name: c.name,
                  response: {
                    result: {
                      error:
                        "Order not placed. You just showed the preview. Do not call place_order in the same turn. Ask the user to reply yes first.",
                    },
                  },
                },
              });
              continue;
            }

            if (!userSaidYes || userAskedToOrder) {
              fnResponses.push({
                functionResponse: {
                  name: c.name,
                  response: {
                    result: {
                      error:
                        "Order not placed. The user has not explicitly confirmed. Call preview_order, show items and total, and ask them to reply yes.",
                    },
                  },
                },
              });
              continue;
            }
          }

          const out = await callMcpTool(
            origin,
            token,
            c.name,
            (c.args as Record<string, unknown>) || {},
          );

          if (c.name === "preview_order") {
            previewedThisTurn = true;
            const preview = out as PreviewToolResult;
            if (preview.confirmation_id) {
              lastPreview = preview;
            }
          }

          fnResponses.push({
            functionResponse: { name: c.name, response: { result: out } },
          });
        }
        contents.push({ role: "user", parts: fnResponses });
        continue;
      }

      const replyText = response.text();

      if (lastPreview && !replyText.includes(lastPreview.confirmation_id || "__")) {
        return NextResponse.json({ reply: formatPreview(lastPreview) });
      }

      if (lastPreview && !replyText.includes("Items:")) {
        return NextResponse.json({ reply: formatPreview(lastPreview) });
      }

      return NextResponse.json({ reply: replyText });
    }

    return NextResponse.json({
      reply: "Sorry, I could not finish that in time. Please try again.",
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}