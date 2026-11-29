// POST /api/fare/estimate
// Body: {
//   type:       "DELIVERY" | "RIDE"   (default DELIVERY)
//   pickup:     { lat, lng, label? },
//   dropoff:    { lat, lng, label? },
//   vehicleClass,
//   cargoWeightKg,                    (DELIVERY only)
//   passengers?,                      (RIDE only, subject to vehicle capacity)
//   scheduledAt?: ISO string          (changes surge based on scheduled hour)
// }
// Returns fare, distance, duration and road geometry when available.

import { NextRequest, NextResponse } from "next/server";
import { newRoadQuote } from "@/lib/road-quote";
import { RoutingError } from "@/lib/road-routing";
import { requireCustomer } from "@/lib/customer-access";
import { limitRequests, RateLimitError } from "@/lib/request-guard";
import { VEHICLES, isBookingVehicle, PASSENGER_CAPACITY, type VehicleClass } from "@/lib/constants";
import { withRequestLog, safeErrorCode } from "@/lib/request-guard";
import { parsePickupSchedule } from "@/lib/pickup-schedule";
import { platformSettings } from "@/lib/platform-settings";
import { bookingServiceAreaError } from "@/lib/service-area";
import { timeBooking, withBookingTelemetry } from "@/lib/booking-telemetry";

async function handlePOST(req: NextRequest) {
  try {
    const session = await timeBooking("auth", requireCustomer);
    await timeBooking("db.rate_limit", () => limitRequests("customer:fare", session.uid, 30, 60000));
    const body = await req.json();
    const {
      type = "DELIVERY",
      pickup,
      dropoff,
      vehicleClass,
      cargoWeightKg,
      passengers,
      scheduledAt,
    } = body as {
      type?: "DELIVERY" | "RIDE";
      pickup: { lat: number; lng: number; label?: string };
      dropoff: { lat: number; lng: number; label?: string };
      vehicleClass: VehicleClass;
      cargoWeightKg?: number;
      passengers?: number;
      scheduledAt?: string;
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
    if (!isBookingVehicle(vehicleClass)) {
      return NextResponse.json({ error: "Choose Motor, Tricycle or Car." }, { status: 400 });
    }
    const coverageError = bookingServiceAreaError(pickup, dropoff);
    if (coverageError) return NextResponse.json({ error: coverageError, code: "SERVICE_UNAVAILABLE" }, { status: 422 });
    const {settings}=await timeBooking("db.settings", platformSettings);
    if((type==="RIDE"&&!settings.rideEnabled)||(type==="DELIVERY"&&!settings.deliveryEnabled)||!settings.vehicles.includes(vehicleClass)) return NextResponse.json({error:"This service or vehicle is temporarily unavailable for new bookings."},{status:409});
    let when: Date;
    try { when = parsePickupSchedule(scheduledAt) ?? new Date(); }
    catch { return NextResponse.json({ error: "Choose a valid pickup date and time (Philippine time)." }, { status: 400 }); }
    if (!Number.isFinite(when.getTime()) || (scheduledAt && when.getTime() <= Date.now())) {
      return NextResponse.json({ error: "Choose a future pickup time." }, { status: 400 });
    }

    if (type === "RIDE") {
      const pax = Number(passengers ?? 1);
      const capacity = PASSENGER_CAPACITY[vehicleClass] ?? 1;
      if (!Number.isInteger(pax) || pax < 1 || pax > capacity) {
        return NextResponse.json({ error: `Choose 1${capacity > 1 ? `–${capacity}` : ""} passenger${capacity > 1 ? "s" : ""} for ${VEHICLES[vehicleClass].label}.` }, { status: 400 });
      }
      const quote = await newRoadQuote(session.uid, { type: "RIDE", pickup, dropoff, vehicleClass, passengers: pax, when, scheduledAt: scheduledAt ? when : null, settings });
      return NextResponse.json({
        routeQuote: quote.routeQuote, routingSource: quote.routingSource,
        routeCoordinates: quote.routeCoordinates,
        distanceKm: quote.distanceKm,
        straightLineKm: quote.straightLineKm,
        surgeMultiplier: quote.surgeMultiplier,
        fare: quote.fare,
        etaMinutes: quote.etaMinutes,
        vehicle: {
          id: quote.vehicle.id,
          label: quote.vehicle.label,
          includedKm: quote.vehicle.includedKm,
          perKm: quote.vehicle.perKm,
          longHaulPerKm: quote.vehicle.longHaulPerKm,
        },
      });
    }

    const weight = Number(cargoWeightKg ?? 1);
    if (cargoWeightKg == null || !Number.isFinite(weight) || weight <= 0) {
      return NextResponse.json(
        { error: "Enter a package weight above 0 kg." },
        { status: 400 },
      );
    }

    const v = VEHICLES[vehicleClass];
    if (weight > v.capacityKg) {
      return NextResponse.json(
        {
          error: `${v.label} carries up to ${v.capacityKg} kg. Choose a larger vehicle.`,
        },
        { status: 400 },
      );
    }

    const quote = await newRoadQuote(session.uid, {
      type: "DELIVERY", scheduledAt: scheduledAt ? when : null,
      settings,
      pickup,
      dropoff,
      vehicleClass,
      cargoWeightKg: weight,
      when,
    });

    return NextResponse.json({
      routeQuote: quote.routeQuote, routingSource: quote.routingSource,
      routeCoordinates: quote.routeCoordinates,
      distanceKm: quote.distanceKm,
      straightLineKm: quote.straightLineKm,
      surgeMultiplier: quote.surgeMultiplier,
      fare: quote.fare,
      etaMinutes: quote.etaMinutes,
      vehicle: {
        id: v.id,
        label: v.label,
        capacityKg: v.capacityKg,
        freeWeightKg: v.freeWeightKg,
        includedKm: quote.vehicle.includedKm,
        perKm: quote.vehicle.perKm,
        longHaulPerKm: quote.vehicle.longHaulPerKm,
      },
    });
  } catch (err) {
    if (err instanceof RateLimitError) throw err;
    if (err instanceof RoutingError) return NextResponse.json({ error: err.message, code: err.code, retryAfterSeconds: err.retryAfterSeconds }, { status: err.status, headers: err.retryAfterSeconds ? { "Retry-After": String(err.retryAfterSeconds) } : {} });
    if (err && typeof err === "object" && "status" in err && typeof err.status === "number") return NextResponse.json({error: err instanceof Error ? err.message : "Fare unavailable."}, {status: err.status});
    console.error("[fare/estimate] error", { code: safeErrorCode(err) });
    return NextResponse.json(
      { error: "Failed to compute fare." },
      { status: 500 },
    );
  }
}

export const POST = withBookingTelemetry("fare", withRequestLog("customer:fare/estimate:POST", handlePOST));
