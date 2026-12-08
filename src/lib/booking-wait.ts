import { requestExpiresAt } from "./job-expiry";
import type { BookingStatus, BookingType } from "./constants";
import { PAYMENT_METHOD_LABEL, isDemoPayment, type PaymentMethod, type PaymentStatus } from "./payment-policy";

export const LONG_BOOKING_WAIT_MS = 3 * 60_000;
export type WaitingBooking = {
  id: string; type: BookingType; status: BookingStatus; createdAt: string;
  scheduledAt?: string | null; dispatch?: { phase: string } | null;
  riderReleasedAt?: string | null; cancellationReason?: string | null;
  paymentMethod?: string; paymentStatus?: PaymentStatus; totalFare?: number;
};

export function bookingPaymentFeedback(booking: Pick<WaitingBooking, "type" | "status" | "paymentMethod" | "paymentStatus">) {
  const method = booking.paymentMethod;
  if (method === "CASH") return {
    kind: "cash" as const, method: "Cash", label: booking.status === "CANCELLED" ? "No payment due" : booking.type === "RIDE" ? "Pay your driver at drop-off" : "Pay at drop-off",
  };
  if (!method || !isDemoPayment(method)) return null;
  const label = booking.paymentStatus === "REFUNDED" ? "Test refund recorded"
    : booking.paymentStatus === "PAID" ? "Test payment received" : null;
  return label ? { kind: "online" as const, method: PAYMENT_METHOD_LABEL[method as PaymentMethod], label } : null;
}

export function cancelledBookingFeedback(booking: Pick<WaitingBooking, "status" | "type" | "cancellationReason" | "paymentMethod" | "paymentStatus">) {
  if (booking.status !== "CANCELLED") return null;
  const expired = booking.cancellationReason?.startsWith("Request expired:") ?? false;
  const refunded = bookingPaymentFeedback(booking)?.kind === "online" && booking.paymentStatus === "REFUNDED";
  const person = booking.type === "RIDE" ? "driver" : "rider";
  return {
    title: refunded ? "Test refund recorded" : expired ? "Booking expired" : "Booking cancelled",
    message: expired ? `No ${person} accepted before the booking expired.`
      : refunded ? "Your booking was cancelled." : null,
    expired,
    refunded,
  };
}

export function isAwaitingAcceptance(status: string) {
  return status === "PENDING" || status === "MATCHED";
}

/** Time without acceptance is not evidence that the entire driver pool is unavailable. */
export function bookingWaitFeedback(booking: WaitingBooking, now: number) {
  if (!isAwaitingAcceptance(booking.status)) return null;
  const person = booking.type === "RIDE" ? "driver" : "rider";
  const scheduled = Date.parse(booking.scheduledAt ?? "");
  const created = Date.parse(booking.createdAt);
  if (booking.status === "PENDING" && Number.isFinite(scheduled) && scheduled > now) {
    return { kind: "scheduled", title: "Pickup is scheduled", message: "A " + person + " can accept this booking when pickup is due.", wait: null };
  }
  const start = Math.max(Number.isFinite(created) ? created : now, Number.isFinite(scheduled) ? scheduled : 0);
  const elapsed = Math.max(0, now - start);
  const minutes = Math.floor(elapsed / 60_000);
  const remaining = Math.max(0, Math.ceil((requestExpiresAt(booking).getTime() - now) / 60_000));
  const deadline = remaining ? `Booking expires in about ${remaining} min` : "Checking if the booking expired…";
  const subject = booking.type === "RIDE" ? "Driver" : "Rider";
  const wait = minutes < 1 ? "Waiting less than a minute" : "Waiting " + minutes + (minutes === 1 ? " minute" : " minutes");
  if (booking.status === "MATCHED") return {
    kind: "offered", title: subject + " matched",
    message: `We’re waiting for the ${person} to accept.`, wait, deadline,
  };
  if (booking.riderReleasedAt) return {
    kind: "replacement", title: subject + " cancelled",
    message: `We’re looking for another ${person}.`, wait, deadline,
  };
  if (booking.dispatch?.phase === "SEARCHING") return {
    kind: "matching", title: "Finding a " + person, message: "We’re looking near your pickup.", wait, deadline,
  };
  return elapsed >= LONG_BOOKING_WAIT_MS ? {
    kind: "long", title: "No " + person + " has accepted yet",
    message: "We’re still looking near your pickup.", wait, deadline,
  } : {
    kind: "waiting", title: "Finding a " + person,
    message: "We’ll update you as soon as there’s a match.", wait, deadline,
  };
}

/** A late check must not undo a newer acceptance or cancellation. */
export function mergeBookingUpdate<T extends { updatedAt?: string }>(current: T, update: Partial<T>): T {
  const previous = Date.parse(current.updatedAt ?? "");
  const incoming = Date.parse(update.updatedAt ?? "");
  return Number.isFinite(previous) && Number.isFinite(incoming) && incoming < previous ? current : { ...current, ...update };
}
