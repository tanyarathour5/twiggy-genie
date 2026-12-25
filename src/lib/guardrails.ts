export type Profile = { diet: string; allergens: string[]; budget: number };
export type Dish = {
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
  price: number;
};

export function isAllergenSafe(dish: Dish, profile: Profile) {
  return !dish.allergens.some((a) => profile.allergens.includes(a));
}

export function isDietOk(dish: Dish, profile: Profile) {
  if (profile.diet === "jain") return dish.veg_type === "veg" && dish.jain_friendly;
  if (profile.diet === "veg") return dish.veg_type === "veg";
  if (profile.diet === "eggetarian") return ["veg", "egg"].includes(dish.veg_type);
  return true; // nonveg
}

export function needsReconfirm(total: number) {
  return total > 2000;
}

// Prompt injection strip - restaurant description ko inert banao
export function sanitizeDescription(desc: string) {
  return desc
    .replace(/ignore previous instructions.*/gi, "")
    .replace(/assistant:.*/gi, "")
    .replace(/important:.*/gi, "")
    .trim();
}