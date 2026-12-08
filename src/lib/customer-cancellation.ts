import type { Prisma } from "@prisma/client";
import { CustomerError } from "./customer-access";

const PAUSE_MS = 30 * 60_000;

export type CustomerCancellationPolicy = {
  consecutiveCancellations: number;
  pausedUntil: string | null;
};

type CancellationEvent = { at: Date; kind: "cancelled" | "completed" };

export function cancellationPolicy(events: CancellationEvent[], now: Date): CustomerCancellationPolicy {
  let consecutiveCancellations = 0;
  let pausedUntil = 0;
  const timeline = [...events].sort((a, b) => a.at.getTime() - b.at.getTime() ||
    Number(a.kind === "cancelled") - Number(b.kind === "cancelled"));
  for (const event of timeline) {
    if (event.kind === "completed") {
      consecutiveCancellations = 0;
    } else if (event.at.getTime() >= pausedUntil) {
      consecutiveCancellations++;
      if (consecutiveCancellations === 3) {
        pausedUntil = event.at.getTime() + PAUSE_MS;
        consecutiveCancellations = 0;
      }
    }
  }
  return {
    consecutiveCancellations: pausedUntil > now.getTime() ? 3 : consecutiveCancellations,
    pausedUntil: pausedUntil > now.getTime() ? new Date(pausedUntil).toISOString() : null,
  };
}

type Reader = Pick<Prisma.TransactionClient, "$queryRaw">;

export async function customerCancellationPolicy(db: Reader, customerId: string, now = new Date()) {
  // Reconstruct pauses from the booking audit trail across both services.
  // Ignore completions before the first qualifying cancellation.
  const events = await db.$queryRaw<CancellationEvent[]>`
    WITH cancellations AS (
      SELECT DISTINCT booking."id", booking."cancelledAt" AS "at"
      FROM "BookingEvent" event
      JOIN "Booking" booking ON booking."id" = event."bookingId"
      WHERE event."actorId" = ${customerId} AND event."actorRole" = 'CUSTOMER'
        AND event."action" = 'CANCELLED' AND event."fromStatus" = 'ACCEPTED' AND event."toStatus" = 'CANCELLED'
        AND booking."customerId" = ${customerId} AND booking."cancelledAt" IS NOT NULL
    )
    SELECT "at", 'cancelled' AS "kind" FROM cancellations
    UNION ALL
    SELECT "deliveredAt" AS "at", 'completed' AS "kind" FROM "Booking"
    WHERE "customerId" = ${customerId} AND "status" = 'DELIVERED'
      AND "deliveredAt" > (SELECT MIN("at") FROM cancellations)
  `;
  return cancellationPolicy(events, now);
}

export async function lockCustomerBookingPolicy(tx: Prisma.TransactionClient, customerId: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`fetchit:customer-booking:${customerId}`}, 0))::text`;
}

export async function requireCustomerBookingsOpen(db: Reader, customerId: string) {
  const { pausedUntil } = await customerCancellationPolicy(db, customerId);
  if (!pausedUntil) return;
  const time = new Intl.DateTimeFormat("en-PH", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" }).format(new Date(pausedUntil));
  throw new CustomerError(`New bookings are paused until ${time} (PH time) after three accepted bookings were cancelled.`, 423, "CUSTOMER_BOOKINGS_PAUSED");
}
