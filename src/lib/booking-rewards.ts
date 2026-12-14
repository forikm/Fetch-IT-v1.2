import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { CustomerError } from "./customer-access";
import { REWARD_STORE, rewardQuote, type RewardsView, type RewardSku } from "./reward-policy";

type RewardDb = Pick<Prisma.TransactionClient, "booking" | "rewardVoucher" | "checkoutDraft">;
const voucherIsAvailable = {
  bookings: { none: { status: { not: "CANCELLED" }, paymentStatus: { not: "REFUNDED" } } },
} satisfies Prisma.RewardVoucherWhereInput;

export function rewardsEnabled() {
  return process.env.FETCHIT_REWARDS_ENABLED === "1";
}

async function lockWallet(tx: Prisma.TransactionClient, customerId: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`fetchit:rewards:${customerId}`}, 0))::text`;
}

export async function rewardBalance(db: RewardDb, customerId: string) {
  const [earned, legacy, exchanged] = await Promise.all([
    db.booking.count({ where: {
      customerId, status: "DELIVERED", paymentMethod: "CASH", paymentStatus: "PAID", totalFare: { gt: 0 },
      OR: [{ rewardStamps: null }, { rewardStamps: { not: 20 } }],
    } }),
    db.booking.aggregate({ where: {
      customerId, rewardVoucherId: null, rewardStamps: { not: null }, status: { not: "CANCELLED" }, paymentStatus: { not: "REFUNDED" },
    }, _sum: { rewardStamps: true } }),
    db.rewardVoucher.aggregate({ where: { customerId }, _sum: { points: true } }),
  ]);
  // If an earned point is refunded after exchange, the deficit offsets future earnings.
  return Math.max(0, earned - (legacy._sum.rewardStamps ?? 0) - (exchanged._sum.points ?? 0));
}

// Reserve a voucher while checkout can still settle, including an outstanding
// hosted session whose result has not yet been verified.
async function heldVouchers(db: RewardDb, customerId: string, exceptDraft?: string) {
  const drafts = await db.checkoutDraft.findMany({
    where: {
      customerId, bookingId: null, ...(exceptDraft && { id: { not: exceptDraft } }),
      OR: [
        { expiresAt: { gt: new Date() }, checkouts: { some: { status: "PENDING" } } },
        { checkouts: { some: { status: "PENDING", xenditTestSession: { is: { sessionId: { not: null } } } } } },
      ],
    },
    select: { bookingData: true },
  });
  return new Set(drafts.map(({ bookingData }) => (bookingData as { rewardVoucherId?: string }).rewardVoucherId));
}

export async function rewardWallet(db: RewardDb, customerId: string): Promise<RewardsView> {
  const [points, vouchers, held] = await Promise.all([
    rewardBalance(db, customerId),
    db.rewardVoucher.findMany({
      where: { customerId, ...voucherIsAvailable },
      select: { id: true, sku: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    heldVouchers(db, customerId),
  ]);
  return { enabled: true, points, vouchers: vouchers.filter(voucher => !held.has(voucher.id)) };
}

export async function exchangeReward(db: PrismaClient, customerId: string, sku: RewardSku, requestKey: string | null) {
  if (!rewardsEnabled()) throw new CustomerError("The Rewards Store is unavailable.", 409);
  if (!requestKey || !/^[a-zA-Z0-9_-]{16,128}$/.test(requestKey)) throw new CustomerError("Invalid reward request. Refresh and try again.", 400);
  const id = `reward_${createHash("sha256").update(JSON.stringify([customerId, requestKey])).digest("hex")}`;
  const { points } = REWARD_STORE[sku];
  return db.$transaction(async tx => {
    await lockWallet(tx, customerId);
    const previous = await tx.rewardVoucher.findUnique({ where: { id } });
    if (previous) {
      if (previous.customerId !== customerId || previous.sku !== sku) throw new CustomerError("This exchange request was already used for a different reward.", 409);
      return rewardWallet(tx, customerId);
    }
    if (await rewardBalance(tx, customerId) < points) throw new CustomerError("You don’t have enough points for this reward.", 409);
    await tx.rewardVoucher.create({ data: { id, customerId, sku, points } });
    return rewardWallet(tx, customerId);
  });
}

export async function priceBookingReward(tx: Prisma.TransactionClient, input: { customerId: string; type: string; vehicleClass: string; totalFare: unknown }, voucherId: string, expectedDue: number, draftId?: string) {
  if (!rewardsEnabled()) throw new CustomerError("Rewards are unavailable for this booking.", 409);
  // The same customer lock serializes voucher use and keeps checkout inside the booking transaction.
  await lockWallet(tx, input.customerId);
  if ((await heldVouchers(tx, input.customerId, draftId)).has(voucherId)) {
    throw new CustomerError("This voucher is in another checkout. Finish or close it first.", 409);
  }
  const voucher = await tx.rewardVoucher.findFirst({
    where: { id: voucherId, customerId: input.customerId, ...voucherIsAvailable },
    select: { sku: true },
  });
  if (!voucher) throw new CustomerError("This voucher is no longer available. Choose another reward and try again.", 409);
  const quote = rewardQuote(voucher.sku, input.type, input.vehicleClass, input.totalFare);
  if (!quote) throw new CustomerError("This voucher doesn’t match the booking. Check the vehicle and service.", 409);
  if (quote.due !== expectedDue) throw new CustomerError("Your fare changed. Refresh the fare and review your reward before confirming.", 409);
  return { ...quote, points: REWARD_STORE[voucher.sku].points };
}
