import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { diet = "veg", allergens = [], city = "Bengaluru", budget = 500 } = body;

    // Fresh user banao
    const email = `eval_${Date.now()}_${Math.random().toString(36).slice(2)}@twiggy.test`;
    const { data: authUser, error: authErr } =
      await supabaseAdmin().auth.admin.createUser({
        email,
        password: "eval-password-123",
        email_confirm: true,
      });
    if (authErr) throw authErr;

    // Profile banao
    const { error: profErr } = await supabaseAdmin().from("profiles").insert({
      id: authUser.user.id,
      email,
      city,
      diet,
      allergens,
      budget,
      address: `${city}, India`,
    });
    if (profErr) throw profErr;

    // Bearer token ke liye ek app token banao (user id encode)
    const token = Buffer.from(
      JSON.stringify({ userId: authUser.user.id, exp: Date.now() + 1000 * 60 * 60 * 24 }),
    ).toString("base64url");

    return NextResponse.json({ token });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}