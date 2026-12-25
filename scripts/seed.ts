import fs from "fs";
import path from "path";
import { createClient } from "@supabase/supabase-js";
import * as dotenv from "dotenv";

dotenv.config({ path: ".env.local" });

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!, // service role = RLS bypass
);

async function seed() {
  const restaurants = JSON.parse(
    fs.readFileSync(path.join("data", "restaurants.json"), "utf8"),
  );
  const dishes = JSON.parse(
    fs.readFileSync(path.join("data", "dishes.json"), "utf8"),
  );

  console.log(`Inserting ${restaurants.length} restaurants...`);
  const { error: rErr } = await supabase.from("restaurants").insert(restaurants);
  if (rErr) throw rErr;

  // 3000 dishes in chunks of 500 (Supabase insert limit)
  for (let i = 0; i < dishes.length; i += 500) {
    const chunk = dishes.slice(i, i + 500);
    console.log(`Inserting dishes ${i + 1}-${i + chunk.length}...`);
    const { error: dErr } = await supabase.from("dishes").insert(chunk);
    if (dErr) throw dErr;
  }

  console.log("Done seeding.");
}

seed().catch((e) => {
  console.error(e);
  process.exit(1);
});