import type { Prisma } from "@prisma/client";
import { activeBookingStatuses } from "./booking-status-query";
import { CustomerError } from "./customer-access";
import { staleRequestWhere } from "./job-expiry";

type Reader = Pick<Prisma.TransactionClient, "booking" | "demoCheckout">;
export type RideBookingConflict = { activeRideId: string } | { checkoutId: string };

function findActiveRide(db: Reader, customerId: string) {
  return db.booking.findFirst({
    where: { customerId, type: "RIDE", status: { in: activeBookingStatuses }, NOT: staleRequestWhere() },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
}

export async function findRideBookingConflict(db: Reader, customerId: string, draftId?: string): Promise<RideBookingConflict | null> {
  const active = await findActiveRide(db, customerId);
  if (active) return { activeRideId: active.id };

  // Keep the slot until Xendit confirms the outcome. An expired quote alone
  // does not rule out a payment made just before expiry.
  const pending = await db.demoCheckout.findFirst({
    where: {
      status: "PENDING",
      xenditTestSession: { is: { sessionId: { not: null } } },
      draft: { customerId, bookingId: null, ...(draftId && { id: { not: draftId } }), bookingData: { path: ["type"], equals: "RIDE" } },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  return pending ? { checkoutId: pending.id } : null;
}

// Call while holding the existing customer booking lock. A verified Xendit
// payment already has a slot, so only check for a conflicting live ride.
export async function requirePassengerRideSlot(
  db: Reader, customerId: string, type: string | undefined, draftId?: string, verifiedPayment = false,
) {
  if (type !== "RIDE") return;
  const active = verifiedPayment ? await findActiveRide(db, customerId) : null;
  const conflict = verifiedPayment ? (active && { activeRideId: active.id }) : await findRideBookingConflict(db, customerId, draftId);
  if (!conflict) return;
  if ("activeRideId" in conflict) throw new CustomerError("Finish your current ride before booking another.", 409, "ACTIVE_PASSENGER_RIDE");
  throw new CustomerError("Finish or close your previous ride checkout before booking another ride.", 409, "RIDE_CHECKOUT_PENDING");
}
