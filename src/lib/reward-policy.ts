import { amountInCents } from "./payment-policy";

export const REWARD_RULES = {
  MOTORCYCLE: { discount: 15, standardFare: 60 },
  TRICYCLE: { discount: 10, standardFare: 50 },
  SEDAN: { discount: 25, standardFare: 130 },
} as const;

export type RewardVehicle = keyof typeof REWARD_RULES;

export const REWARD_STORE = {
  MOTORCYCLE_DISCOUNT: { points: 5, vehicle: "MOTORCYCLE", title: "₱15 off Motorcycle" },
  TRICYCLE_DISCOUNT: { points: 5, vehicle: "TRICYCLE", title: "₱10 off Tricycle" },
  CAR_DISCOUNT: { points: 5, vehicle: "SEDAN", title: "₱25 off Car" },
  STANDARD_RIDE: { points: 20, vehicle: null, title: "Free standard ride" },
} as const;

export type RewardSku = keyof typeof REWARD_STORE;
export type RewardVoucherView = { id: string; sku: RewardSku };
export type RewardsView = { enabled: boolean; points: number; vouchers: RewardVoucherView[] };
export const REWARD_SKUS = Object.keys(REWARD_STORE) as RewardSku[];

export function isRewardSku(value: unknown): value is RewardSku {
  return typeof value === "string" && Object.hasOwn(REWARD_STORE, value);
}

export function isRewardVehicle(vehicle: string): vehicle is RewardVehicle {
  return Object.hasOwn(REWARD_RULES, vehicle);
}

export function rewardQuote(sku: RewardSku, bookingType: string, vehicle: string, fare: unknown) {
  if (!isRewardVehicle(vehicle)) return null;
  const fareCents = amountInCents(typeof fare === "number" ? fare : String(fare));
  const rule = REWARD_RULES[vehicle];
  const item = REWARD_STORE[sku];
  if (fareCents === null) return null;
  if (sku === "STANDARD_RIDE" && bookingType === "RIDE") {
    const discountCents = Math.min(fareCents, rule.standardFare * 100);
    return { discount: discountCents / 100, due: (fareCents - discountCents) / 100 };
  }
  if (item.vehicle === vehicle && fareCents > rule.discount * 100) return { discount: rule.discount, due: (fareCents - rule.discount * 100) / 100 };
  return null;
}
