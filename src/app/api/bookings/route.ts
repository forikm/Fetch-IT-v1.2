import { bookingWithPickupStage, customerBookingEvents } from "@/lib/customer-booking-pickup";
import { dispatchSelect } from '@/lib/matching-policy';
import { withRequestLog, RateLimitError, limitRequests, safeErrorCode } from "@/lib/request-guard";
import { bookingView, riderSelect } from "@/lib/db-data";
import type { Prisma } from "@prisma/client";
// /api/bookings
// GET — list bookings for the signed-in customer, optionally
//       filtered by product type (?type=DELIVERY|RIDE).
// POST — create a new booking (customer only):
//        • type=DELIVERY (default) — cargo booking with weight-based fare
//        • type=RIDE               — passenger booking with upfront fare
//        Newly created bookings sit on the open jobs board
//        (/api/rider/available) until a rider claims them.

import { NextRequest, NextResponse } from "next/server";
import { requireCustomer, CustomerError, customerErrorResponse } from "@/lib/customer-access";
import { expireRiderOffers } from "@/lib/dispatch";
import { db } from "@/lib/db";
import { getSession } from "@/lib/session";
import {
  VEHICLES,
  isBookingVehicle,
  PASSENGER_CAPACITY,
  type VehicleClass,
} from "@/lib/constants";
import { confirmedRoadQuote } from "@/lib/road-quote";
import { RoutingError } from "@/lib/road-routing";
import { omitTicket } from "@/lib/ticket";
import { bookingAttemptId, findBookingAttempt, createBookingWithRetry } from "@/lib/booking-create";
import { amountInCents, PAYMENT_METHOD_LABEL, isDemoPayment, type PaymentMethod } from "@/lib/payment-policy";
import { prepareOnlineCheckout } from "@/lib/online-checkout";
import { parsePickupSchedule } from "@/lib/pickup-schedule";
import { platformSettings } from "@/lib/platform-settings";
import { bookingServiceAreaError } from "@/lib/service-area";
import { schedulePushDelivery } from "@/lib/push-delivery";
import { timeBooking, withBookingTelemetry } from "@/lib/booking-telemetry";

async function handleGET(req: NextRequest) {
  try {
    const session = await timeBooking("auth", requireCustomer);

    await timeBooking("db.expiry", () => expireRiderOffers(db));
    const url = new URL(req.url);
    const filter = url.searchParams.get("filter") || "active"; // active | history | all
    const pageSize = filter === "history" ? 10 : 100;
    const type = url.searchParams.get("type");
    const query = url.searchParams.get("q")?.trim().slice(0, 200);
    const status = url.searchParams.get("status");
    const cursor = url.searchParams.get("cursor");
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    if ((from && !Number.isFinite(Date.parse(from))) || (to && !Number.isFinite(Date.parse(to)))) throw new CustomerError("Choose valid history dates.", 400);
    const date = filter === "history" ? url.searchParams.get("date") : null;
    let finishedOn: Prisma.BookingWhereInput | undefined;
    const orderBy: Prisma.BookingOrderByWithRelationInput[] = [];
    if (date) {
      let start: Date;
      try { start = parsePickupSchedule(`${date}T00:00`)!; }
      catch { throw new CustomerError("Choose a valid history date.", 400); }
      const range = { gte: start, lt: new Date(start.getTime() + 86_400_000) };
      finishedOn = { OR: [{ status: "CANCELLED", cancelledAt: range }, { status: "DELIVERED", deliveredAt: range }] };
    }
    if (filter === "history" && status === "CANCELLED") orderBy.push({ cancelledAt: { sort: "desc", nulls: "last" } });
    if (filter === "history" && status === "DELIVERED") orderBy.push({ deliveredAt: { sort: "desc", nulls: "last" } });
    orderBy.push({ createdAt: "desc" }, { id: "desc" });

    const where = { customerId: session.uid };

    const statusFilter: Prisma.BookingWhereInput =
      filter === "active"
        ? { status: { in: ["PENDING", "MATCHED", "ACCEPTED", "PICKED_UP", "IN_TRANSIT"] } }
        : filter === "history"
          ? { status: { in: ["DELIVERED", "CANCELLED"] } }
          : {};

    const bookings = await timeBooking("db.booking_list", () => db.booking.findMany({
      where: {
        ...where,
        ...statusFilter,
        ...(filter === "history" && (status === "DELIVERED" || status === "CANCELLED") ? { status } : {}),
        ...(filter === "history" && query ? { OR: [{ refCode: { contains: query, mode: "insensitive" as const } }, { pickupLabel: { contains: query, mode: "insensitive" as const } }, { dropoffLabel: { contains: query, mode: "insensitive" as const } }] } : {}),
        ...(finishedOn ? { AND: [finishedOn] } : filter === "history" && (from || to) ? { createdAt: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } } : {}),
        ...(type === "DELIVERY" || type === "RIDE" ? { type } : {}),
      },
      orderBy,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: { dispatch: { select: dispatchSelect },
        customer: { select: { id: true, name: true, phone: true } },
        rider: { select: riderSelect },
        liveLocation: { select: { lat: true, lng: true, createdAt: true } },
        deliveryProofs: true,
        events: customerBookingEvents,
      },
      take: pageSize + 1,
    }));

    // This is the customer app — the R0001/D0001 tracking ticket is a
    // rider-only artifact (see src/lib/ticket.ts) and never leaves the server
    // here.
    const page = bookings.slice(0, pageSize);
    return NextResponse.json({ bookings: page.map(booking => omitTicket(bookingView(bookingWithPickupStage(booking)))), nextCursor: bookings.length > pageSize ? page[page.length - 1].id : null }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof RateLimitError) throw error; return customerErrorResponse(error); }
}

async function handlePOST(req: NextRequest) {
  try {
    const session = await timeBooking("auth", getSession);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (session.role !== "CUSTOMER") {
      return NextResponse.json(
        { error: "Only customers can create bookings." },
        { status: 403 },
      );
    }
    // getSession already checks the live account, role, ban and reset cutoff.
    // Avoid repeating that database read on every confirmation.

    const body = await req.json();
    if (!body || typeof body !== "object") throw new CustomerError("Booking details are required.", 400);
    const requestedMethod = body.paymentMethod ?? "CASH";
    if (typeof requestedMethod !== "string" || !Object.hasOwn(PAYMENT_METHOD_LABEL, requestedMethod)) throw new CustomerError("Choose a valid payment method.", 400);
    // Fully covered rides use the existing voucher settlement at completion.
    // createBookingWithRetry verifies the zero balance under the wallet lock.
    const paymentMethod = body.reward?.due === 0 ? "CASH" : requestedMethod;
    body.paymentMethod = paymentMethod;
    const attemptId = bookingAttemptId(session.uid, req.headers.get("Idempotency-Key"));
    const [{ settings }, previous] = await Promise.all([
      timeBooking("db.settings", platformSettings),
      timeBooking("db.idempotency", () => findBookingAttempt(db, attemptId, body)),
    ]);
    const paymentData = { paymentMethod: paymentMethod as PaymentMethod, ...(isDemoPayment(paymentMethod) ? { demoCommissionBps: Math.round(settings.commissionPercent*100) } : {}) };
    if (previous) { schedulePushDelivery(previous.id); return NextResponse.json({ booking: omitTicket(bookingView(previous)) }); }
    const requestedReward = body.reward;
    if (requestedReward != null && (
      typeof requestedReward.voucherId !== "string" || !/^reward_[a-f0-9]{64}$/.test(requestedReward.voucherId) ||
      typeof requestedReward.due !== "number" || (requestedReward.due !== 0 && amountInCents(requestedReward.due) === null))) {
      throw new CustomerError("Choose a valid voucher from your Rewards Store.", 400);
    }
    const reward = requestedReward ? { voucherId: requestedReward.voucherId, due: requestedReward.due, actorName: session.name } : undefined;
    async function submit(type: "RIDE" | "DELIVERY", data: Omit<Prisma.BookingUncheckedCreateInput, "refCode" | "ticketId">) {
      if (isDemoPayment(paymentMethod)) {
        const checkout = await timeBooking("db.checkout_prepare", () => prepareOnlineCheckout(db, data, body, reward));
        if (checkout.bookingId) {
          const booking = await findBookingAttempt(db, checkout.bookingId, body);
          if (!booking) throw new CustomerError("Booking unavailable.", 409);
          return NextResponse.json({ booking: omitTicket(bookingView(booking)) });
        }
        return NextResponse.json(checkout);
      }
      const booking = await createBookingWithRetry(db, type, data, body, settings, reward);
      schedulePushDelivery(booking.id);
      return NextResponse.json({ booking: omitTicket(bookingView(booking)) });
    }
    const {
      type = "DELIVERY",
      pickup,
      dropoff,
      vehicleClass,
      cargoWeightKg,
      cargoNotes,
      scheduledAt,
      passengers,
    } = body as {
      type?: "DELIVERY" | "RIDE";
      pickup: { lat: number; lng: number; label: string };
      dropoff: { lat: number; lng: number; label: string };
      vehicleClass: VehicleClass;
      cargoWeightKg?: number;
      cargoNotes?: string;
      scheduledAt?: string;
      passengers?: number;
    };

    if (!pickup || !dropoff || !vehicleClass) {
      return NextResponse.json(
        { error: "Missing required fields." },
        { status: 400 },
      );
    }
    if (type !== "RIDE" && type !== "DELIVERY") {
      return NextResponse.json({ error: "Choose ride or delivery." }, { status: 400 });
    }
    if((type==="RIDE" && !settings.rideEnabled)||(type==="DELIVERY" && !settings.deliveryEnabled)) throw new CustomerError("This service is temporarily paused for new bookings.",409);
    if(!settings.vehicles.includes(vehicleClass)) throw new CustomerError("This vehicle is temporarily unavailable for new bookings.",409);
    if (!isBookingVehicle(vehicleClass)) {
      return NextResponse.json({ error: "Choose Motor, Tricycle or Car." }, { status: 400 });
    }
    if (typeof pickup.label !== "string" || typeof dropoff.label !== "string" || !pickup.label.trim() || !dropoff.label.trim() || pickup.label.length > 500 || dropoff.label.length > 500) {
      return NextResponse.json(
        { error: "Pickup and drop-off addresses are required." },
        { status: 400 },
      );
    }
    if ([pickup, dropoff].some(point => typeof point.lat !== "number" || typeof point.lng !== "number" || !Number.isFinite(point.lat) || !Number.isFinite(point.lng) || Math.abs(point.lat) > 90 || Math.abs(point.lng) > 180)) {
      return NextResponse.json({ error: "Choose valid pickup and drop-off locations." }, { status: 400 });
    }
    let scheduledDate: Date | null;
    const coverageError = bookingServiceAreaError(pickup, dropoff);
    if (coverageError) return NextResponse.json({ error: coverageError, code: "SERVICE_UNAVAILABLE" }, { status: 422 });
    try { scheduledDate = parsePickupSchedule(scheduledAt); }
    catch { throw new CustomerError("Choose a valid pickup date and time (Philippine time).", 400); }
    if (scheduledDate && (!Number.isFinite(scheduledDate.getTime()) || scheduledDate.getTime() <= Date.now())) {
      return NextResponse.json({ error: "Choose a future pickup time." }, { status: 400 });
    }

    await timeBooking("db.rate_limit", () => limitRequests("customer:booking", session.uid, 30, 5 * 60_000));
    const isRide = type === "RIDE";

    if (isRide) {
      // ---------- RIDE ----------
      const pax = Number(passengers ?? 1);
      const capacity = PASSENGER_CAPACITY[vehicleClass] ?? 1;
      if (!Number.isInteger(pax) || pax < 1 || pax > capacity) {
        return NextResponse.json(
          { error: `Choose 1${capacity > 1 ? `–${capacity}` : ""} passenger${capacity > 1 ? "s" : ""} for ${VEHICLES[vehicleClass].label}.` },
          { status: 400 },
        );
      }

      const quote = await confirmedRoadQuote(body.routeQuote, session.uid, {
        type: "RIDE", passengers: pax, scheduledAt: scheduledDate,
        settings,
        pickup,
        dropoff,
        vehicleClass,
        when: scheduledDate ?? new Date(),
      });

      return await submit("RIDE", {
        ...paymentData,
        id: attemptId,
        type: "RIDE",
        customerId: session.uid,
        pickupLabel: pickup.label,
        pickupLat: pickup.lat,
        pickupLng: pickup.lng,
        dropoffLabel: dropoff.label,
        dropoffLat: dropoff.lat,
        dropoffLng: dropoff.lng,
        vehicleClass,
        cargoWeightKg: 0,
        passengers: pax,
        scheduledAt: scheduledDate,
        distanceKm: quote.distanceKm,
        baseFare: quote.fare.baseFare,
        surgeMultiplier: quote.surgeMultiplier,
        totalFare: quote.fare.totalFare,
        ...(quote.fare.pricingVersion ? { fareBreakdown: quote.fare as unknown as Prisma.InputJsonValue } : {}),
        ...(quote.fare.pricingVersion && isDemoPayment(paymentMethod) ? { demoCommissionBps: 0 } : {}),
        currency: quote.fare.currency,
        status: "PENDING",
        events: { create: { actorId: session.uid, actorName: session.name, actorRole: "CUSTOMER", action: "CREATED", toStatus: "PENDING" } },
        etaMinutes: quote.etaMinutes,
      });
    }

    // ---------- DELIVERY ----------
    const weight = Number(cargoWeightKg ?? 1);
    if (!Number.isFinite(weight) || weight <= 0) {
      return NextResponse.json(
        { error: "Enter a valid cargo weight." },
        { status: 400 },
      );
    }
    if (weight > VEHICLES[vehicleClass].capacityKg) {
      return NextResponse.json(
        { error: "Cargo exceeds vehicle capacity." },
        { status: 400 },
      );
    }

    const quote = await confirmedRoadQuote(body.routeQuote, session.uid, {
      type: "DELIVERY", scheduledAt: scheduledDate,
      settings,
      pickup,
      dropoff,
      vehicleClass,
      cargoWeightKg: weight,
      when: scheduledDate ?? new Date(),
    });
    const { distanceKm, surgeMultiplier, fare } = quote;
    const eta = quote.etaMinutes;

    return await submit("DELIVERY", {
      ...paymentData,
      id: attemptId,
      type: "DELIVERY",
      customerId: session.uid,
      pickupLabel: pickup.label,
      pickupLat: pickup.lat,
      pickupLng: pickup.lng,
      dropoffLabel: dropoff.label,
      dropoffLat: dropoff.lat,
      dropoffLng: dropoff.lng,
      vehicleClass,
      cargoWeightKg: weight,
      cargoNotes: cargoNotes ?? null,
      scheduledAt: scheduledDate,
      distanceKm,
      baseFare: fare.baseFare,
      surgeMultiplier,
      totalFare: fare.totalFare,
      ...(fare.pricingVersion ? { fareBreakdown: fare as unknown as Prisma.InputJsonValue } : {}),
      ...(fare.pricingVersion && isDemoPayment(paymentMethod) ? { demoCommissionBps: 0 } : {}),
      currency: fare.currency,
      status: "PENDING",
      events: { create: { actorId: session.uid, actorName: session.name, actorRole: "CUSTOMER", action: "CREATED", toStatus: "PENDING" } },
      etaMinutes: eta,
    });
  } catch (err) {
    if (err instanceof RoutingError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    if (err instanceof RateLimitError) throw err;
    if (err instanceof CustomerError) return customerErrorResponse(err);
    console.error("[bookings POST] error", { code: safeErrorCode(err) });
    return NextResponse.json(
      { error: "Failed to create booking." },
      { status: 500 },
    );
  }
}

export const GET = withBookingTelemetry("list", withRequestLog("customer:bookings:GET", handleGET));
export const POST = withBookingTelemetry("confirm", withRequestLog("customer:bookings:POST", handlePOST));
