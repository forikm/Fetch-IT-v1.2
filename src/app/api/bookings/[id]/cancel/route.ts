import { withRequestLog, RateLimitError } from "@/lib/request-guard";
import { recordBookingEvent } from "@/lib/booking-events";
import { bookingView } from "@/lib/db-data";
// POST /api/bookings/[id]/cancel
// Customers can cancel before pickup. Once the rider has picked
// up the cargo (PICKED_UP / IN_TRANSIT), cancellation is blocked.

import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireCustomer, customerErrorResponse } from "@/lib/customer-access";
import { omitTicket } from "@/lib/ticket";
import { cancelDemoPayment } from "@/lib/demo-payments";
import { customerCancellationPolicy, lockCustomerBookingPolicy } from "@/lib/customer-cancellation";

type Params = { params: Promise<{ id: string }> };

async function handleGET(_req: NextRequest, { params }: Params) {
  try {
    const { uid } = await requireCustomer();
    const { id } = await params;
    const booking = await db.booking.findUnique({ where: { id, customerId: uid }, select: { status: true } });
    if (!booking) return NextResponse.json({ error: "Booking not found." }, { status: 404 });
    const cancellationPolicy = booking.status === "ACCEPTED" ? await customerCancellationPolicy(db, uid) : null;
    return NextResponse.json({ cancellationPolicy }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof RateLimitError) throw error;
    return customerErrorResponse(error);
  }
}

async function handlePOST(req: NextRequest, { params }: Params) {
  try {
    const session = await requireCustomer();
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    const body = await req.json().catch(() => null);
    if (typeof body?.reason !== "string" || !body.reason.trim() || body.reason.length > 500) return NextResponse.json({ error: "Choose a cancellation reason of up to 500 characters." }, { status: 400 });
    const booking = await db.booking.findUnique({ where: { id } });
    if (!booking) {
      return NextResponse.json({ error: "Booking not found." }, { status: 404 });
    }
    if (session.role !== "CUSTOMER" || booking.customerId !== session.uid) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (!["PENDING", "MATCHED", "ACCEPTED"].includes(booking.status)) {
      return NextResponse.json(
        {
          error:
            "Cannot cancel a booking after the package has been picked up.",
        },
        { status: 400 },
      );
    }
    const result = await db.$transaction(async tx => {
      if (booking.status === "ACCEPTED") await lockCustomerBookingPolicy(tx, session.uid);
      await tx.$queryRaw`SELECT "id" FROM "Booking" WHERE "id" = ${id} FOR UPDATE`;
      const changed = await tx.booking.updateMany({
        where: { id, customerId: session.uid, status: booking.status },
        data: { status: "CANCELLED", cancelledAt: new Date(), cancellationReason: body.reason.trim(), assignmentExpiresAt: null },
      });
      if (changed.count) {
        const locked = await tx.booking.findUniqueOrThrow({ where: { id } });
        await cancelDemoPayment(tx, locked, session);
        await recordBookingEvent(tx, id, session, { action: "CANCELLED", fromStatus: booking.status, toStatus: "CANCELLED", riderId: locked.riderId, reason: body.reason.trim() });
      }
      const cancellationPolicy = changed.count && booking.status === "ACCEPTED"
        ? await customerCancellationPolicy(tx, session.uid)
        : null;
      return { changed, cancellationPolicy };
    }, { maxWait: 10000, timeout: 20000 });
    if (result.changed.count === 0) return NextResponse.json({ error: "Booking status changed. Refresh and try again." }, { status: 409 });
    const updated = await db.booking.findUnique({ where: { id } });
    if (!updated) return NextResponse.json({ error: "Booking not found." }, { status: 404 });
    return NextResponse.json({ booking: omitTicket(bookingView(updated)), cancellationPolicy: result.cancellationPolicy });
  } catch (error) {
    if (error instanceof RateLimitError) throw error;
    return customerErrorResponse(error);
  }
}

export const GET = withRequestLog("customer:bookings/[id]/cancel:GET", handleGET);
export const POST = withRequestLog("customer:bookings/[id]/cancel:POST", handlePOST);
