import type { Prisma } from "@prisma/client";
import { CustomerError } from "./customer-access";

export function requiredBookingRating(db: Pick<Prisma.TransactionClient, "booking">, customerId: string) {
  return db.booking.findFirst({
    where: {
      customerId,
      status: "DELIVERED",
      review: { is: null },
      rider: { is: { reviewsAsRider: { none: { customerId } } } },
    },
    orderBy: [{ deliveredAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }, { id: "asc" }],
    select: { id: true, refCode: true, type: true, rider: { select: { name: true } } },
  });
}

export async function requireCompletedBookingRatings(db: Pick<Prisma.TransactionClient, "booking">, customerId: string) {
  const booking = await requiredBookingRating(db, customerId);
  if (booking) {
    const name = booking.rider?.name.trim() || (booking.type === "RIDE" ? "your driver" : "your rider");
    throw new CustomerError(`Rate ${name} before making a new booking.`, 409, "RATING_REQUIRED");
  }
}
