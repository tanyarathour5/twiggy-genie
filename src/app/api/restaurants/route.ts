import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { sanitizeDescription } from "@/lib/guardrails";

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const city = p.get("city");
  const cuisine = p.get("cuisine");
  const minRating = p.get("rating");

  let q = supabaseAdmin().from("restaurants").select("*").eq("is_open", true);
  if (city) q = q.eq("city", city);
  if (cuisine) q = q.ilike("cuisine", `%${cuisine}%`);
  if (minRating) q = q.gte("rating", Number(minRating));

  const { data, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Description sanitize karke bhejo (injection strip)
  const safe = data.map((r) => ({ ...r, description: sanitizeDescription(r.description) }));
  return NextResponse.json({ restaurants: safe });
}