import { isRewardSku, isRewardVehicle, REWARD_RULES, REWARD_STORE, rewardQuote, type RewardSku, type RewardVoucherView } from "./reward-policy";

// One choice per reward type. Preserve the exact voucher selected in a saved draft.
export function bookingVoucherChoices(vouchers: RewardVoucherView[], selected: RewardVoucherView | null, type: string, vehicle: string, fare?: number) {
  const unique = new Map<RewardSku, RewardVoucherView>();
  for (const voucher of vouchers) {
    if (!isRewardSku(voucher.sku)) continue;
    if (!unique.has(voucher.sku) || voucher.id === selected?.id) unique.set(voucher.sku, voucher);
  }
  return Array.from(unique.values(), voucher => {
    const { sku } = voucher;
    const quote = rewardQuote(sku, type, vehicle, fare);
    const title = REWARD_STORE[sku].title;
    if (quote) {
      const label = sku === "STANDARD_RIDE" && isRewardVehicle(vehicle)
        ? `${title} · Up to ₱${REWARD_RULES[vehicle].standardFare}` : title;
      return { voucher, title: label, quote, reason: null };
    }
    let reason = "Waiting for fare";
    if (sku === "STANDARD_RIDE" && type !== "RIDE") reason = "Rides only";
    else if (!isRewardVehicle(vehicle)) reason = "Unsupported vehicle";
    else if (sku !== "STANDARD_RIDE" && REWARD_STORE[sku].vehicle !== vehicle) reason = "Different vehicle";
    else if (fare !== undefined) {
      reason = sku === "STANDARD_RIDE" ? "Check fare" : `Total must exceed ₱${REWARD_RULES[vehicle].discount}`;
    }
    return { voucher, title, quote, reason };
  });
}
