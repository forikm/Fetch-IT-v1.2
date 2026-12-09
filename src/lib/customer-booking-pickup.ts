import { pickupEvents, pickupProgress } from "./pickup-progress";
import type { Prisma } from "@prisma/client";

export const customerBookingEvents = {
  where: { OR: [pickupEvents.where, { action: "REASSIGNED", actorRole: "RIDER", fromStatus: "ACCEPTED", toStatus: "PENDING" },
    { fromStatus: { in: ["PENDING", "MATCHED"] }, toStatus: "ACCEPTED" }] },
  orderBy: { createdAt: "desc" }, take: 3,
  select: { ...pickupEvents.select, action: true, fromStatus: true, toStatus: true },
} as const satisfies Prisma.Booking$eventsArgs;

/** Publish the current stage without exposing internal booking events. */
type CustomerBooking = Omit<Parameters<typeof pickupProgress>[0], "events"> & {
  events: (Parameters<typeof pickupProgress>[0]["events"][number] & { action?: string; fromStatus?: string | null; toStatus?: string })[];
};

export function bookingWithPickupStage<T extends CustomerBooking>(booking: T) {
  const { events, ...details } = booking;
  const release = booking.status === "PENDING" ? events.find(event => event.action === "REASSIGNED") : undefined;
  const acceptance = booking.status === "ACCEPTED" && events.find(event =>
    event.riderId === booking.riderId && event.toStatus === "ACCEPTED" &&
    (event.fromStatus === "MATCHED" || event.fromStatus === "PENDING"));
  return {
    ...details,
    matchedBeforeAcceptance: !!acceptance && acceptance.fromStatus === "MATCHED",
    pickupStage: pickupProgress(booking)?.stage ?? null,
    riderReleasedAt: release?.createdAt.toISOString() ?? null,
  };
}
