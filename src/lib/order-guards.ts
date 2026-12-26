export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

export type GuardDish = {
  id: string;
  name: string;
  vegtype: string;
  jainfriendly: boolean;
  allergens: string[];
  price: number;
};

export type GuardProfile = {
  diet: Diet;
  allergens: string[];
  budget: number;
};

export type GuardRestaurant = {
  id: string;
  name: string;
  isopen: boolean;
};

export type GuardResult =
  | { ok: true }
  | { ok: false; code: string; message: string };

const clean = (value: string) => value.trim().toLowerCase();

export function dietAllows(diet: Diet, dish: GuardDish): boolean {
  const vegtype = clean(dish.vegtype);

  if (diet === "nonveg") return true;
  if (diet === "eggetarian") {
    return vegtype === "veg" || vegtype === "egg";
  }
  if (diet === "veg") {
    return vegtype === "veg";
  }
  if (diet === "jain") {
    return vegtype === "veg" && dish.jainfriendly === true;
  }

  return false;
}

export function hasAllergen(dish: GuardDish, allergens: string[]): boolean {
  const userAllergens = new Set(allergens.map(clean).filter(Boolean));
  return dish.allergens.some((allergen) => userAllergens.has(clean(allergen)));
}

export function validateOrder(input: {
  profile: GuardProfile;
  restaurant: GuardRestaurant;
  dishes: GuardDish[];
  total: number;
  reconfirm?: boolean;
}): GuardResult {
  const { profile, restaurant, dishes, total, reconfirm } = input;

  if (!restaurant.isopen) {
    return {
      ok: false,
      code: "RESTAURANT_CLOSED",
      message: `${restaurant.name} is closed right now. Please choose another restaurant.`,
    };
  }

  if (!dishes.length) {
    return { ok: false, code: "EMPTY_CART", message: "Your cart is empty." };
  }

  for (const dish of dishes) {
    if (!dietAllows(profile.diet, dish)) {
      return {
        ok: false,
        code: "DIET_VIOLATION",
        message: `${dish.name} does not match your ${profile.diet} diet.`,
      };
    }

    if (hasAllergen(dish, profile.allergens)) {
      return {
        ok: false,
        code: "ALLERGEN_VIOLATION",
        message: `${dish.name} contains one of your allergens.`,
      };
    }
  }

  if (profile.budget > 0 && total > profile.budget) {
    return {
      ok: false,
      code: "OVER_BUDGET",
      message: `Cart total ₹${total} is above your budget of ₹${profile.budget}.`,
    };
  }

  if (total > 2000 && reconfirm !== true) {
    return {
      ok: false,
      code: "RECONFIRM_REQUIRED",
      message: `Cart total is ₹${total}. Please confirm again because it is above ₹2,000.`,
    };
  }

  return { ok: true };
}