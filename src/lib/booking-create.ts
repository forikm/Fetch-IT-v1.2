import { dispatchSelect } from './matching-policy';
import { queueRiderPushTask } from "./rider-push-tasks";
import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { generateTicketId, type TicketType } from "./ticket";
import { generateRefCode } from "./fare";
import { riderSelect } from "./db-data";
import { CustomerError } from "./customer-access";
import { parsePickupSchedule } from "./pickup-schedule";
import type { PlatformSettings } from "./platform-policy";
import { timeBooking } from "./booking-telemetry";
import { requireCompletedBookingRatings } from "./booking-rating";
import { priceBookingReward } from "./booking-rewards";
import { cashDueForBooking } from "./payment-policy";
import { requirePassengerRideSlot } from "./active-passenger-ride";
import { lockCustomerBookingPolicy, requireCustomerBookingsOpen } from "./customer-cancellation";

export const bookingAttemptInclude = { dispatch: { select: dispatchSelect }, customer: { select: { id: true, name: true, phone: true } }, rider: { select: riderSelect } } as const;

// A customer-scoped deterministic primary key makes retries safe across servers
// without an additional table or a database migration. Old clients may omit it.
export function bookingAttemptId(customerId: string, key: string | null) {
  if (key === null) return undefined;
  if (!/^[a-zA-Z0-9_-]{16,128}$/.test(key)) throw new CustomerError("Invalid booking request. Refresh and try again.", 400);
  return `booking_${createHash("sha256").update(JSON.stringify([customerId, key])).digest("hex")}`;
}

type RequestDetails = {
  type?: unknown; pickup?: { label?: unknown; lat?: unknown; lng?: unknown };
  dropoff?: { label?: unknown; lat?: unknown; lng?: unknown }; vehicleClass?: unknown;
  cargoWeightKg?: unknown; passengers?: unknown; cargoNotes?: unknown; scheduledAt?: unknown; paymentMethod?: unknown;
  reward?: { voucherId?: unknown; due?: unknown } | null;
};

export async function findBookingAttempt(db: PrismaClient, id: string | undefined, body: RequestDetails) {
  if (!id) return null;
  const booking = await db.booking.findUnique({ where: { id }, include: bookingAttemptInclude });
  if (!booking) return null;
  const type = body.type ?? "DELIVERY";
  let scheduled: number | null;
  try { scheduled = parsePickupSchedule(body.scheduledAt)?.getTime() ?? null; }
  catch { throw new CustomerError("Choose a valid pickup date and time (Philippine time).", 400); }
  if (booking.type !== type || booking.vehicleClass !== body.vehicleClass || booking.paymentMethod !== (body.paymentMethod ?? "CASH") ||
      (booking.rewardVoucherId ?? null) !== (body.reward?.voucherId ?? null) ||
      (booking.rewardVoucherId && cashDueForBooking(booking.totalFare, booking.rewardDiscount) !== body.reward?.due) ||
      booking.pickupLabel !== body.pickup?.label || booking.pickupLat !== body.pickup?.lat || booking.pickupLng !== body.pickup?.lng ||
      booking.dropoffLabel !== body.dropoff?.label || booking.dropoffLat !== body.dropoff?.lat || booking.dropoffLng !== body.dropoff?.lng ||
      booking.cargoWeightKg !== (type === "RIDE" ? 0 : Number(body.cargoWeightKg ?? 1)) ||
      booking.passengers !== (type === "RIDE" ? Number(body.passengers ?? 1) : 1) ||
      booking.cargoNotes !== (type === "RIDE" ? null : body.cargoNotes ?? null) ||
      (booking.scheduledAt?.getTime() ?? null) !== scheduled) {
    throw new CustomerError("This booking request was already used for different details. Check its status before starting another booking.", 409, "BOOKING_ATTEMPT_CONFLICT");
  }
  return booking;
}

export async function createBookingWithRetry(
  db: PrismaClient, type: TicketType, data: Omit<Prisma.BookingUncheckedCreateInput, "refCode" | "ticketId">, body: RequestDetails,
  settings: Pick<PlatformSettings, "automatchingEnabled">,
  reward?: { voucherId: string; due: number; actorName: string },
) {
  for (let attempt = 0; ; attempt++) {
    try {
      const booking = await timeBooking("db.transaction", () => db.$transaction(async tx => {
        await lockCustomerBookingPolicy(tx, data.customerId);
        await requireCustomerBookingsOpen(tx, data.customerId);
        await requirePassengerRideSlot(tx, data.customerId, type);
        await requireCompletedBookingRatings(tx, data.customerId);
        const quote = reward && await priceBookingReward(tx, { ...data, type }, reward.voucherId, reward.due);
        const ticketId = await timeBooking("db.ticket_counter", () => generateTicketId(tx, type));
        // Do not load related users while holding the shared counter row lock.
        // Reuse the settings validated with the fare. A nested durable dispatch
        // avoids re-reading configuration while holding the shared ticket lock.
        const now = new Date();
        const scheduledAt = data.scheduledAt ? new Date(data.scheduledAt) : null;
        const booking = await timeBooking("db.booking_write", () => tx.booking.create({ data: { ...data, ticketId, refCode: generateRefCode(type === "RIDE" ? "RIDE" : "FIT"),
          dispatch: { create: { phase: settings.automatchingEnabled ? "SEARCHING" : "OPEN", nextAt: scheduledAt && scheduledAt > now ? scheduledAt : now } },
          ...(quote && reward ? {
            rewardVoucherId: reward.voucherId, rewardStamps: quote.points, rewardDiscount: quote.discount,
            paymentEvents: { create: {
              actorId: data.customerId, actorName: reward.actorName, actorRole: "CUSTOMER", action: "REWARD_APPLIED",
              amount: quote.discount, fromStatus: "UNPAID", toStatus: "UNPAID", reason: `${quote.points}-point voucher applied to the booking fare.`,
            } },
          } : {}),
        } }));
        await timeBooking("db.notification_outbox", () => queueRiderPushTask(tx, booking.id, "NEW_REQUEST", booking.id));
        return booking;
      }, { maxWait: 10000, timeout: 15000 }));
      // The create committed. A failed detail read can be recovered with the
      // same request key on the next explicit confirmation.
      return await timeBooking("db.booking_detail", () => db.booking.findUniqueOrThrow({ where: { id: booking.id }, include: bookingAttemptInclude }));
    } catch (error) {
      const previous = await findBookingAttempt(db, data.id, body);
      if (previous) return previous;
      const code = (error as { code?: string }).code;
      const target = (error as { meta?: { target?: unknown } }).meta?.target;
      const refCollision = code === "P2002" && Array.isArray(target) && target.includes("refCode");
      // Only retry rolled-back transactions or a reference collision. Never
      // automatically repeat an ambiguous write from an old client without a key.
      if (attempt >= 1 || (!refCollision && code !== "P2028" && code !== "P2034")) throw error;
      await new Promise(resolve => setTimeout(resolve, 100 + Math.random() * 150));
    }
  }
}
