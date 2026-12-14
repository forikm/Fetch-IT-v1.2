import { requestExpiresAt } from "./job-expiry";
import type { BookingStatus, BookingType } from "./constants";
import { cashDueForBooking, PAYMENT_METHOD_LABEL, isDemoPayment, type PaymentMethod, type PaymentStatus } from "./payment-policy";

export const LONG_BOOKING_WAIT_MS = 3 * 60_000;
export type WaitingBooking = {
  id: string; type: BookingType; status: BookingStatus; createdAt: string;
  scheduledAt?: string | null; dispatch?: { phase: string; ranking?: string | null } | null;
  riderReleasedAt?: string | null; matchedBeforeAcceptance?: boolean; cancellationReason?: string | null;
  paymentMethod?: string; paymentStatus?: PaymentStatus; totalFare?: number; rewardDiscount?: number;
};

export function bookingPaymentFeedback(booking: Pick<WaitingBooking, "type" | "status" | "paymentMethod" | "paymentStatus" | "totalFare" | "rewardDiscount">) {
  const method = booking.paymentMethod;
  const due = booking.totalFare === undefined ? undefined : cashDueForBooking(booking.totalFare, booking.rewardDiscount);
  if (method === "CASH") {
    const covered = !!booking.rewardDiscount && due === 0 && booking.status !== "CANCELLED";
    const label = booking.status === "CANCELLED" ? "No payment due" : covered ? "No cash due"
      : booking.type === "RIDE" ? "Pay your driver at drop-off" : "Pay at drop-off";
    return { kind: "cash" as const, method: covered ? "Voucher" : "Cash", label, due };
  }
  if (!method || !isDemoPayment(method)) return null;
  const label = booking.paymentStatus === "REFUNDED" ? "Simulated refund"
    : booking.paymentStatus === "PAID" ? "Simulated payment received" : null;
  return label ? { kind: "online" as const, ...(due !== undefined && { due }), method: PAYMENT_METHOD_LABEL[method as PaymentMethod], label } : null;
}

export function cancelledBookingFeedback(booking: Pick<WaitingBooking, "status" | "type" | "cancellationReason" | "paymentMethod" | "paymentStatus">) {
  if (booking.status !== "CANCELLED") return null;
  const expired = booking.cancellationReason?.startsWith("Request expired:") ?? false;
  const refunded = bookingPaymentFeedback(booking)?.kind === "online" && booking.paymentStatus === "REFUNDED";
  const person = booking.type === "RIDE" ? "driver" : "rider";
  return {
    title: expired ? "Booking expired" : "Booking cancelled",
    message: expired ? `No ${person} accepted.` : null,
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
    return { kind: "scheduled", title: "Pickup scheduled", message: "Matching starts at pickup time.", wait: null };
  }
  const start = Math.max(Number.isFinite(created) ? created : now, Number.isFinite(scheduled) ? scheduled : 0);
  const elapsed = Math.max(0, now - start);
  const minutes = Math.floor(elapsed / 60_000);
  const remaining = Math.max(0, Math.ceil((requestExpiresAt(booking).getTime() - now) / 60_000));
  const deadline = remaining ? `Expires in about ${remaining} min` : "Checking expiry…";
  const subject = booking.type === "RIDE" ? "Driver" : "Rider";
  const wait = minutes < 1 ? "Waiting less than a minute" : "Waiting " + minutes + (minutes === 1 ? " minute" : " minutes");
  if (booking.status === "MATCHED") return {
    kind: "offered", title: subject + " matched",
    message: `Waiting for the ${person} to accept.`, wait, deadline,
  };
  if (booking.riderReleasedAt) return {
    kind: "replacement", title: subject + " cancelled",
    message: `Find another ${person} or cancel.`, wait, deadline,
  };
  if (booking.dispatch?.phase === "OPEN" && booking.dispatch.ranking === "no_eligible_rider") return {
    kind: "no-match", title: `No ${person} available right now`,
    message: "Keep this booking open or cancel and try again later.", wait, deadline,
  };
  if (booking.dispatch?.phase === "SEARCHING") return {
    kind: "matching", title: "Finding a " + person, message: "Searching near your pickup.", wait, deadline,
  };
  return elapsed >= LONG_BOOKING_WAIT_MS ? {
    kind: "long", title: "No " + person + " has accepted yet",
    message: "Still searching near your pickup.", wait, deadline,
  } : {
    kind: "waiting", title: "Finding a " + person,
    message: null, wait, deadline,
  };
}

/** A late check must not undo a newer acceptance or cancellation. */
export function mergeBookingUpdate<T extends { updatedAt?: string }>(current: T, update: Partial<T>): T {
  const previous = Date.parse(current.updatedAt ?? "");
  const incoming = Date.parse(update.updatedAt ?? "");
  return Number.isFinite(previous) && Number.isFinite(incoming) && incoming < previous ? current : { ...current, ...update };
}
