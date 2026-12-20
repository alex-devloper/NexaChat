export type PlanId = "free" | "pro" | "business";

type StoredUser = {
  plan?: string;
  planExpiresAt?: string | null;
};

function readUser(): StoredUser {
  try {
    return JSON.parse(localStorage.getItem("user") || "{}") || {};
  } catch {
    return {};
  }
}

/** Plan the signed-in user has paid for and that is still active. */
export function myPlan(): PlanId {
  const user = readUser();
  const plan = user.plan;
  if (plan !== "pro" && plan !== "business") return "free";
  if (!user.planExpiresAt) return "free";
  return new Date(user.planExpiresAt).getTime() > Date.now() ? plan : "free";
}

export function isPaid(): boolean {
  return myPlan() !== "free";
}

export function isBusiness(): boolean {
  return myPlan() === "business";
}

export const PLAN_NAMES: Record<PlanId, string> = {
  free: "Free",
  pro: "Pro",
  business: "Business",
};
