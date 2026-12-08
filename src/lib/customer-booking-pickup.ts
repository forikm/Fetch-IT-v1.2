import { pickupEvents, pickupProgress } from "./pickup-progress";
import type { Prisma } from "@prisma/client";

export const customerBookingEvents = {
  where: { OR: [pickupEvents.where, { action: "REASSIGNED", actorRole: "RIDER", fromStatus: "ACCEPTED", toStatus: "PENDING" }] },
  orderBy: { createdAt: "desc" }, take: 3,
  select: { ...pickupEvents.select, action: true },
} as const satisfies Prisma.Booking$eventsArgs;

/** Publish the current stage without exposing internal booking events. */
type CustomerBooking = Omit<Parameters<typeof pickupProgress>[0], "events"> & {
  events: (Parameters<typeof pickupProgress>[0]["events"][number] & { action?: string })[];
};

export function bookingWithPickupStage<T extends CustomerBooking>(booking: T) {
  const { events, ...details } = booking;
  const release = booking.status === "PENDING" ? events.find(event => event.action === "REASSIGNED") : undefined;
  return {
    ...details,
    pickupStage: pickupProgress(booking)?.stage ?? null,
    riderReleasedAt: release?.createdAt.toISOString() ?? null,
  };
}
