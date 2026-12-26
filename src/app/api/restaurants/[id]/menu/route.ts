import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const { data: restaurant } = await supabaseAdmin
    .from("restaurants").select("*").eq("id", id).single();

  if (!restaurant) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const { data: dishes } = await supabaseAdmin
    .from("dishes").select("*").eq("restaurant_id", id);

  // Simple ETA: prep_minutes + fixed travel estimate
  const withEta = (dishes || []).map((d) => ({
    ...d,
    eta_minutes: d.prep_minutes + 12, // travel buffer, baad mein distance se refine
  }));

  return NextResponse.json({ restaurant, dishes: withEta });
}