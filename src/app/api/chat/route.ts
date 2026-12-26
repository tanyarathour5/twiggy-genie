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
    description: "Preview the cart and get a confirmation id. Must be called before place_order.",
    parameters: { type: SchemaType.OBJECT, properties: {} },
  },
  {
    name: "place_order",
    description: "Place the order. Requires the confirmation_id returned by preview_order.",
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
        "Always call preview_order before place_order, and use the exact confirmation_id it returns. " +
        "Never invent dish ids, restaurant ids, or order ids — always fetch them with tools first. " +
        "Some dishes will be rejected for allergens or diet — respect those and tell the user. " +
        "When listing dishes or restaurants, present them clearly with names and prices. " +
        "Before placing an order, tell the user the total and ask them to confirm.",
      tools: [{ functionDeclarations: toolDeclarations }],
    });

    const contents: Content[] = messages.map(
      (m: { role: string; content: string }) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      }),
    );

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
          const out = await callMcpTool(
            origin,
            token,
            c.name,
            (c.args as Record<string, unknown>) || {},
          );
          fnResponses.push({
            functionResponse: { name: c.name, response: { result: out } },
          });
        }
        contents.push({ role: "user", parts: fnResponses });
        continue;
      }

      return NextResponse.json({ reply: response.text() });
    }

    return NextResponse.json({
      reply: "Sorry, I could not finish that in time. Please try again.",
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}