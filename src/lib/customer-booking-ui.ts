import type { BookingStatus, BookingType } from "./constants";
import type { PickupStage } from "./pickup-progress";
import type { RideConfirmations } from "./ride-confirmation-policy";

const stageIndex: Record<BookingStatus, number> = {
  PENDING: 0, MATCHED: 0, ACCEPTED: 1, PICKED_UP: 2, IN_TRANSIT: 2, DELIVERED: 3, CANCELLED: -1,
};

/** Customer presentation only: matching and transit remain distinct backend states. */
export function customerProgress(status: BookingStatus, type: BookingType, scheduled = false, confirmations: RideConfirmations = {}, pickupStage?: PickupStage | null) {
  const ride = type === "RIDE";
  const tripStage = ride ? status === "PICKED_UP" ? confirmations.customerPickupConfirmedAt ? "On board" : "Pickup verified" : "Trip" : "Picked up";
  const pickupLabel = ride && status === "ACCEPTED" && pickupStage === "ARRIVED" ? "Driver at pickup"
    : ride && status === "ACCEPTED" && pickupStage === "HEADING" ? "Driver heading to pickup"
    : "Accepted";
  const stages = [status === "MATCHED" ? ride ? "Driver matched" : "Rider matched" : "Booked", pickupLabel, tripStage, ride ? "Arrived" : "Delivered"];
  const current = stageIndex[status];
  const messages: Record<BookingStatus, string> = {
    PENDING: scheduled
      ? `Your ${ride ? "ride" : "delivery"} is scheduled. We’ll find a ${ride ? "driver" : "rider"} when pickup is due.`
      : `Waiting for a ${ride ? "driver" : "rider"} to accept your booking.`,
    MATCHED: `A ${ride ? "driver" : "rider"} has been assigned. Waiting for acceptance.`,
    ACCEPTED: ride ? "Your driver accepted your booking. Check their location below." : "Your rider accepted your booking. Check their location below.",
    PICKED_UP: ride ? confirmations.customerPickupConfirmedAt ? "You confirmed pickup. Your driver can now start the trip." : "Your pickup code is verified. Confirm you’re on board before your driver starts the trip." : "Your package has been picked up.",
    IN_TRANSIT: ride ? confirmations.customerDropoffConfirmedAt ? "You confirmed arrival. Waiting for your driver to complete the ride." : "You’re on the way to your drop-off." : "Your package is on the way to drop-off.",
    DELIVERED: ride ? "You’ve arrived at your drop-off." : "Your package has been delivered.",
    CANCELLED: `Your ${ride ? "ride" : "delivery"} was cancelled.`,
  };
  return { stages, current, label: current < 0 ? "Cancelled" : stages[current], message: messages[status] };
}

export function customerStatusLabel(status: BookingStatus, type: BookingType = "DELIVERY", confirmations: RideConfirmations = {}, pickupStage?: PickupStage | null) {
  return customerProgress(status, type, false, confirmations, pickupStage).label;
}

const peso = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", minimumFractionDigits: 0, maximumFractionDigits: 2 });
const pesoWithCents = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function formatPeso(amount: number) { return (Number.isInteger(amount) ? peso : pesoWithCents).format(amount); }

/** The existing quote is route duration, not the rider's time to reach pickup. */
export function routeTimeLabel(type: BookingType) { return type === "RIDE" ? "Est. trip duration" : "Est. delivery duration"; }

export function locationUpdateLabel(at: string, now = Date.now(), type: BookingType = "DELIVERY") {
  const person = type === "RIDE" ? "Driver" : "Rider";
  const timestamp = Date.parse(at);
  if (!Number.isFinite(timestamp)) return `${person} location update unavailable`;
  const minutes = Math.max(0, Math.floor((now - timestamp) / 60_000));
  if (minutes === 0) return `${person} location updated just now`;
  if (minutes < 60) return `${person} location updated ${minutes} min ago`;
  return `${person} location updated ${new Date(timestamp).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} (PH time)`;
}
