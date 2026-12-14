import { cashDueForBooking } from "@/lib/payment-policy";
import { formatPeso } from "@/lib/customer-booking-ui";
import { Car, ChevronRight, Package } from "lucide-react";
import { StatusBadge } from "./status-badge";
import type { BookingStatus } from "@/lib/constants";
import { cancelledBookingFeedback, type WaitingBooking } from "@/lib/booking-wait";

export function BookingHistoryRow({ booking, onOpen, opening = false }: { booking: Pick<WaitingBooking, "rewardDiscount" | "cancellationReason" | "paymentStatus" | "paymentMethod"> & { refCode: string; type: "DELIVERY" | "RIDE"; status: BookingStatus; dropoffLabel: string; totalFare: number; createdAt: string; cancelledAt?: string | null; deliveredAt?: string | null }; onOpen: () => void; opening?: boolean }) {
  const ServiceIcon = booking.type === "RIDE" ? Car : Package;
  const completedDelivery = booking.type === "DELIVERY" && booking.status === "DELIVERED";
  const refund = cancelledBookingFeedback(booking)?.refunded;
  const finishedAt = booking.status === "CANCELLED" ? booking.cancelledAt : booking.deliveredAt;
  return <button type="button" data-service-kind={booking.type} onClick={onOpen} disabled={opening} aria-busy={opening} aria-label={`${completedDelivery ? "View delivery proof" : "View booking"} ${booking.refCode}, ${booking.dropoffLabel}`} className="service-surface flex w-full min-w-0 items-center gap-3 rounded-xl border p-4 text-left motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-wait disabled:opacity-70">
    <ServiceIcon aria-hidden="true" className="service-ink size-5 shrink-0" />
    <span className="min-w-0 flex-1 space-y-2"><span className="flex flex-wrap items-center gap-2"><span className="text-xs text-muted-foreground">{finishedAt ? booking.type === "RIDE" ? "Ride" : "Delivery" : "Booked"} · {new Date(finishedAt ?? booking.createdAt).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })} (PH)</span><StatusBadge status={booking.status} type={booking.type} /></span><span className="block text-sm font-medium break-words [overflow-wrap:anywhere]">{booking.dropoffLabel}</span><span className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground"><span>{booking.refCode}{refund && <span className="font-medium text-foreground"> · Simulated refund</span>}</span><span className="font-medium text-foreground">{formatPeso(cashDueForBooking(booking.totalFare, booking.rewardDiscount))}</span></span></span>
    <span className="service-ink flex shrink-0 flex-col items-end gap-1 text-xs">{opening ? "Loading…" : completedDelivery ? "View proof" : null}<ChevronRight className="h-4 w-4" /></span>
  </button>;
}
