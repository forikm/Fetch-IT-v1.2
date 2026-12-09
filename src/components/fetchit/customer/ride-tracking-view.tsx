"use client";
import { RideSosButton } from "./ride-sos-button";
import { BookingWaitStatus } from "./booking-wait-status";
import { bookingPaymentFeedback, isAwaitingAcceptance } from "@/lib/booking-wait";
import { CustomerPickupProgress } from "./pickup-progress";
import { CustomerRideConfirmations } from "./ride-confirmations";
import { RiderProfile } from "../shared/rider-profile";
import { ChevronDown, Navigation, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { LiveTrackingMap } from "../shared/live-tracking-map";
import { RIDE_ROUTE_COLOR } from "@/lib/road-route";
import { useTrackingUpdates } from "@/hooks/use-tracking-updates";
import { VEHICLES } from "@/lib/constants";
import { BookingTimeline } from "../shared/booking-timeline";
import { formatPeso, locationUpdateLabel, routeTimeLabel } from "@/lib/customer-booking-ui";
import type { Booking } from "./customer-dashboard";
import { BookingActions } from "../shared/booking-actions";
import { RidePickupOtp } from "./ride-pickup-otp";
import { CancelBooking } from "../shared/cancel-booking";
import { useRideLocation } from "@/hooks/use-ride-location";
import { customerPaymentVisible, isDemoPayment } from "@/lib/payment-policy";
import { useBookingRouteChange } from "@/hooks/use-booking-route-change";
import { RouteChangeRequest } from "./route-change-request";

export function RideTrackingView({ ride, onClose, onUpdated, onCancelled, readOnly = false, updatesPaused = false }: {
  ride: Booking; onClose: () => void; onUpdated: (update: Partial<Booking>) => void; onCancelled?: () => void; readOnly?: boolean; updatesPaused?: boolean;
}) {
  const status = ride.status;
  const location = ride.trackingUpdates?.[0];
  const active = ["ACCEPTED", "PICKED_UP", "IN_TRANSIT"].includes(status);
  const paused = readOnly || updatesPaused;
  const routeChange = useBookingRouteChange(ride.id, active && !!ride.riderId);
  const awaitingAcceptance = isAwaitingAcceptance(status);
  const showConfirmation = status === "PICKED_UP" || status === "IN_TRANSIT";
  const hasPaymentSummary = (awaitingAcceptance || status === "CANCELLED") && !!bookingPaymentFeedback(ride);
  const showPayment = !hasPaymentSummary && customerPaymentVisible(ride.type, status, ride.customerDropoffConfirmedAt);
  const { location: customerLocation, message: locationMessage, canRetry: canRetryLocation, retry: retryLocation } = useRideLocation(active);
  useTrackingUpdates<Booking>(ride.id, onUpdated);
  return <div data-service-kind="RIDE" className="flex min-h-0 flex-1 flex-col">
    <DialogHeader className="min-h-14 shrink-0 justify-center border-b px-4 pr-16 text-left sm:px-6 sm:pr-16">
      <DialogTitle data-ride-tracking-title tabIndex={-1} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 outline-none">
        <Navigation aria-hidden="true" className="service-ink size-5 shrink-0" />Your ride
        <span className="text-xs font-medium text-muted-foreground [overflow-wrap:anywhere]">{ride.refCode}</span>
      </DialogTitle>
      <DialogDescription className="sr-only">Your driver, trip map and safety options.</DialogDescription>
    </DialogHeader>
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-3 sm:px-6">
      {status === "ACCEPTED" && <CustomerPickupProgress key={`pickup:${ride.id}:${ride.riderId}`} bookingId={ride.id} pickupStage={ride.pickupStage} matchedBeforeAcceptance={ride.matchedBeforeAcceptance} compact />}
      <BookingWaitStatus key={`wait:${ride.id}`} booking={ride} updatesPaused={paused} readOnly={readOnly} onUpdated={onUpdated} onCancelled={onCancelled} showPayment={status !== "ACCEPTED"} />
      {!awaitingAcceptance && !showConfirmation && status !== "ACCEPTED" && status !== "CANCELLED" && <BookingTimeline status={status} type="RIDE" confirmations={ride} showStages={false} />}
      <CustomerRideConfirmations key={`confirm:${ride.id}`} ride={ride} disabled={paused} onUpdated={onUpdated} />
      {active && ride.rider && <section aria-label="Your driver" className="min-w-0 space-y-2 rounded-2xl border bg-card px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden="true" className="service-ink grid size-10 shrink-0 place-items-center rounded-full bg-primary/10 font-semibold">{ride.rider.name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("")}</span>
          <div className="min-w-0 flex-1">
            <RiderProfile bookingId={ride.id} {...ride.rider} type="RIDE" compact />
            <dl className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
              <div><dt className="sr-only">Vehicle</dt><dd>{VEHICLES[ride.vehicleClass]?.label ?? ride.vehicleClass}</dd></div>
              <div className="min-w-0">
                <dt className="sr-only">Plate number</dt>
                <dd className="font-semibold tracking-wide [overflow-wrap:anywhere]">{ride.rider.vehiclePlate || "Plate unavailable"}</dd>
              </div>
            </dl>
          </div>
        </div>
        {status === "ACCEPTED" && !readOnly && <RidePickupOtp key={`${ride.id}:${ride.riderId}`} bookingId={ride.id} driverAtPickup={ride.pickupStage === "ARRIVED"} />}
      </section>}
      {showPayment && <details key="payment" open={status === "IN_TRANSIT"} className="rounded-2xl border bg-card px-4">
        <summary className="min-h-12 cursor-pointer py-3 text-base font-semibold">Payment, receipt &amp; help</summary>
        <div className="pb-4"><BookingActions booking={ride} readOnly={readOnly} /></div>
      </details>}
      <section aria-label="Trip map" className="space-y-2">
        <RouteChangeRequest change={routeChange} disabled={paused} vehicleClass={ride.vehicleClass}/>
        <div className="relative h-[clamp(13rem,36dvh,19rem)] overflow-hidden rounded-2xl border sm:h-80"><LiveTrackingMap showLiveStatus={active} vehicleClass={ride.vehicleClass} routeColor={RIDE_ROUTE_COLOR} key={ride.id} pickup={{lat:ride.pickupLat,lng:ride.pickupLng}} dropoff={{lat:ride.dropoffLat,lng:ride.dropoffLng}} rider={active && location ? {lat:location.lat,lng:location.lng} : null} customer={customerLocation} currentRoute={routeChange.latest?.currentRoute?.coordinates ?? routeChange.approved?.route.coordinates} proposedRoute={routeChange.latest?.status === 'PENDING' ? routeChange.latest.route.coordinates : undefined} className="absolute inset-0 h-full w-full border-0 rounded-none" /></div>
        {active && paused && <p role="status" className="text-sm font-medium text-amber-800 dark:text-amber-200">Live map paused.</p>}
        <details className="group border-b text-sm">
          <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 py-2 [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 flex-1"><span className="block text-xs text-muted-foreground">Drop-off</span><span className="block truncate font-medium">{ride.dropoffLabel}</span><span className="sr-only">View route details</span></span>
            <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-open:rotate-180" />
          </summary>
          <div className="space-y-3 pb-3">
            <dl className="space-y-2">
              <div><dt className="text-xs text-muted-foreground">A · Pickup</dt><dd className="[overflow-wrap:anywhere]">{ride.pickupLabel}</dd></div>
              <div><dt className="text-xs text-muted-foreground">B · Drop-off</dt><dd className="[overflow-wrap:anywhere]">{ride.dropoffLabel}</dd></div>
            </dl>
            {((active && location) || customerLocation) && <p className="text-xs text-muted-foreground">{active && location && "Orange dot · Driver"}{active && location && customerLocation && "  /  "}{customerLocation && "Blue dot · You"}</p>}
            {active && !paused && location?.createdAt && <p className="text-xs text-muted-foreground">{locationUpdateLabel(location.createdAt, Date.now(), "RIDE")}</p>}
            {locationMessage && !customerLocation && <p role="status">{locationMessage}</p>}
            {canRetryLocation && <Button type="button" variant="outline" className="min-h-12" onClick={retryLocation}>Retry my location</Button>}
          </div>
        </details>
      </section>
      <details className="group border-b text-sm"><summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 font-medium [&::-webkit-details-marker]:hidden"><span>Ride options</span><ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-open:rotate-180" /></summary>
        <div className="space-y-4 pb-4"><div className="space-y-3">{!hasPaymentSummary && !showPayment && <p className="flex justify-between gap-3"><span>{ride.paymentMethod === "CASH" ? "Cash fare" : "Fare"}</span><strong>{formatPeso(ride.totalFare)}</strong></p>}<p>{ride.passengers} {ride.passengers === 1 ? "passenger" : "passengers"}</p>{ride.etaMinutes != null && <p className="text-sm text-muted-foreground">{routeTimeLabel("RIDE")}: about {ride.etaMinutes} min</p>}</div>
        {status !== "CANCELLED" && <BookingTimeline status={status} type="RIDE" confirmations={ride} pickupStage={ride.pickupStage} hideStatus />}
        {ride.rider?.totalDeliveries != null && <dl className="flex justify-between text-sm"><dt>Driver’s completed bookings</dt><dd>{ride.rider.totalDeliveries}</dd></dl>}
        {!showPayment && <BookingActions booking={ride} readOnly={readOnly} hidePayment={hasPaymentSummary} />}
        {status === "ACCEPTED" && <CancelBooking bookingId={ride.id} readOnly={readOnly}
          refundAmount={ride.paymentStatus === "PAID" && ride.paymentMethod && isDemoPayment(ride.paymentMethod) ? ride.totalFare : undefined}
          onCancelled={update => { onUpdated(update); onCancelled?.(); }} />}
        <Button variant="outline" className="w-full" onClick={onClose}>Back to bookings</Button></div>
      </details>
    </div>
    <footer className="flex shrink-0 items-center justify-end gap-2 border-t bg-background px-4 py-2 sm:px-6">
      {active && ride.rider?.phone && <Button asChild variant="ghost" className="min-h-12"><a href={`tel:${ride.rider.phone}`} aria-label={`Call ${ride.rider.name}`}><Phone />Call driver</a></Button>}
      <RideSosButton key={ride.id} bookingId={ride.id} canAlert={active} disabled={readOnly} />
    </footer>
  </div>;
}
