import { bookingWithPickupStage, customerBookingEvents } from "@/lib/customer-booking-pickup";
import { dispatchSelect } from '@/lib/matching-policy';
import { bookingView, riderSelect } from "@/lib/db-data";
import { after, NextRequest, NextResponse } from "next/server";
import { requireCustomer, CustomerError, customerErrorResponse } from "@/lib/customer-access";
import { db } from "@/lib/db";
import { bookingStatusWhere } from "@/lib/booking-status-query";
import { expireRiderOffers } from "@/lib/dispatch";
import { requestHasExpired } from "@/lib/job-expiry";
import { timeBooking, withBookingTelemetry } from "@/lib/booking-telemetry";
import { bookingAttemptId, bookingAttemptInclude } from "@/lib/booking-create";
import { omitTicket } from "@/lib/ticket";

function privateResult(data: unknown) {
  return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
}

async function readAttempt(customerId: string, id: string) {
  const where = { id, customerId };
  const booking = await db.booking.findUnique({ where, include: bookingAttemptInclude });
  if (booking) return privateResult({ booking: omitTicket(bookingView(booking)) });
  const draft = await db.checkoutDraft.findUnique({
    where,
    select: {
      expiresAt: true,
      booking: { include: bookingAttemptInclude },
      checkouts: { orderBy: [{ status: "asc" }, { createdAt: "desc" }], take: 1, select: { id: true, status: true, xenditTestSession: { select: { sessionId: true } } } },
    },
  });
  // Payment can finish between reading the booking and reading the checkout.
  if (draft?.booking) return privateResult({ booking: omitTicket(bookingView(draft.booking)) });
  const checkout = draft?.checkouts[0];
  // A provider session can complete before expiry while its webhook is still pending.
  if (draft && draft.expiresAt <= new Date() && !(checkout?.status === "PENDING" && checkout.xenditTestSession?.sessionId)) {
    return privateResult({ expired: true });
  }
  return privateResult(checkout ? { checkoutUrl: `/checkout/${checkout.id}` } : { pending: true });
}

async function get(req: NextRequest) {
  try {
    const session = await timeBooking("auth", requireCustomer);
    const attemptId = bookingAttemptId(session.uid, req.headers.get("Idempotency-Key"));
    if (attemptId) return await timeBooking("db.booking_attempt_status", () => readAttempt(session.uid, attemptId));
    const ids = [...new Set((req.nextUrl.searchParams.get("ids") ?? "").split(",").filter(Boolean))];
    if (ids.length > 100 || ids.some((id) => id.length > 100)) throw new CustomerError("Too many booking IDs.", 400);
    const onlyTracked = req.nextUrl.searchParams.get("onlyTracked") === "1";
    const includeLocation = onlyTracked && req.nextUrl.searchParams.get("includeLocation") !== "0";
    const bookings = await timeBooking("db.booking_status", () => db.booking.findMany({
      where: bookingStatusWhere(session.uid, ids, onlyTracked),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
      select: { dispatch: { select: { ...dispatchSelect, nextAt: true, workerUntil: true } },
        id: true, refCode: true, type: true, status: true, updatedAt: true,
        paymentMethod: true, paymentStatus: true,
        createdAt: true, cancellationReason: true, scheduledAt: true, dropoffLabel: true, etaMinutes: true, riderId: true,
        totalFare: true, rewardDiscount: true, rewardStamps: true, distanceKm: true, fareBreakdown: true,
        assignmentExpiresAt: true, pickedUpAt: true, customerPaidAt: true, riderReceivedAt: true,
        customerPickupConfirmedAt: true, customerDropoffConfirmedAt: true, matchedAt: true, events: customerBookingEvents,
        rider: { select: riderSelect },
        // Coordinates are needed only while the tracking dialog is open.
        ...(includeLocation ? { liveLocation: { select: { lat: true, lng: true, createdAt: true } } } : {}),
      },
    }));
    // Do not wait for dispatch maintenance to report a match or acceptance.
    const now = new Date();
    if (bookings.some(booking => {
      const { dispatch } = booking;
      const matchingDue = (booking.status === "PENDING" || booking.status === "MATCHED") && dispatch &&
        (dispatch.phase === "SEARCHING" || dispatch.phase === "OFFERED") && dispatch.nextAt <= now &&
        (!dispatch.workerUntil || dispatch.workerUntil <= now);
      return matchingDue || requestHasExpired(booking, now) ||
        (booking.status === "MATCHED" && booking.assignmentExpiresAt && booking.assignmentExpiresAt <= now);
    })) {
      after(async () => { await expireRiderOffers(db); });
    }
    const views = bookings.map(({ assignmentExpiresAt: _offerEnd, pickedUpAt: _pickup, customerPaidAt: _customerPaid, riderReceivedAt: _riderPaid, dispatch, ...booking }) => {
      const matching = dispatch && { phase: dispatch.phase, attempts: dispatch.attempts, pickupEtaSeconds: dispatch.pickupEtaSeconds, ranking: dispatch.ranking };
      return bookingView(bookingWithPickupStage({ ...booking, dispatch: matching }));
    });
    return privateResult({ bookings: views });
  } catch (error) { return customerErrorResponse(error); }
}
export const GET = withBookingTelemetry("status", get);
