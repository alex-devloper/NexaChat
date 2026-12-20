export type PlanId = "free" | "pro" | "business";

export type PlanFeatures = {
  /** Ads are shown on the free plan only. */
  ads: boolean;
  maxUploadMb: number;
  hdPhotos: boolean;
  customWallpaper: boolean;
  chatExport: boolean;
  proBadge: boolean;
  businessProfile: boolean;
};

export const PLAN_PRICES_PAISE: Record<PlanId, number> = {
  free: 0,
  pro: 29900,
  business: 99900,
};

export const PLAN_FEATURES: Record<PlanId, PlanFeatures> = {
  free: {
    ads: true,
    maxUploadMb: 5,
    hdPhotos: false,
    customWallpaper: false,
    chatExport: false,
    proBadge: false,
    businessProfile: false,
  },
  pro: {
    ads: false,
    maxUploadMb: 25,
    hdPhotos: true,
    customWallpaper: true,
    chatExport: true,
    proBadge: true,
    businessProfile: false,
  },
  business: {
    ads: false,
    maxUploadMb: 25,
    hdPhotos: true,
    customWallpaper: true,
    chatExport: true,
    proBadge: true,
    businessProfile: true,
  },
};

/** The plan the user has paid for and that has not expired yet. */
export function getActivePlan(user: any): PlanId {
  if (!user) return "free";
  const plan = user.plan;
  if (plan !== "pro" && plan !== "business") return "free";
  if (!user.planExpiresAt) return "free";
  return new Date(user.planExpiresAt).getTime() > Date.now() ? plan : "free";
}

export function isPaidPlan(user: any): boolean {
  return getActivePlan(user) !== "free";
}

export function isBusinessPlan(user: any): boolean {
  return getActivePlan(user) === "business";
}

export function featuresFor(user: any): PlanFeatures {
  return PLAN_FEATURES[getActivePlan(user)];
}
