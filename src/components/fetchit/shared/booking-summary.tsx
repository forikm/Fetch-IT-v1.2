"use client";
import { MapPin } from "lucide-react";
import { BookingWaitStatus } from "../customer/booking-wait-status";
import { DeliveryReceipt } from "../customer/delivery-receipt";
import { bookingPaymentFeedback, isAwaitingAcceptance, type WaitingBooking } from "@/lib/booking-wait";
import type { Booking } from "../customer/customer-dashboard";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { useAppStore } from "@/lib/store";
import { BookingActions } from "./booking-actions";
import { StatusBadge } from "./status-badge";
import { Button } from "@/components/ui/button";
import { cashDueForBooking } from "@/lib/payment-policy";
import { formatPeso } from "@/lib/customer-booking-ui";

type SummaryBooking = WaitingBooking & Pick<Booking, "refCode" | "pickupLabel" | "dropoffLabel" | "totalFare" | "customerDropoffConfirmedAt" | "riderId" | "rider">;
export function BookingSummary({ booking, onRepeat, onDetails, onUpdated, onCancelled, updatesPaused = false }: { booking: SummaryBooking; onUpdated: (update: Partial<Booking>) => void; onCancelled: () => void; updatesPaused?: boolean; onRepeat: () => void; onDetails: () => void }) {
  const online = useOnlineStatus();
  const offlineAccess = useAppStore(state => state.offlineAccess);
  const completedDelivery = booking.type === "DELIVERY" && booking.status === "DELIVERED";
  const hasFeedback = isAwaitingAcceptance(booking.status) || booking.status === "ACCEPTED" || booking.status === "CANCELLED";
  const payment = bookingPaymentFeedback(booking);
  const hasPaymentSummary = hasFeedback && !!payment;
  return <div className="min-w-0 space-y-3">
    <div data-service-kind={booking.type} className="flex min-w-0 items-start gap-2.5">
      <MapPin aria-hidden="true" className="service-ink mt-0.5 size-5 shrink-0" />
      <div className="min-w-0">
        <h3 className="text-base font-semibold [overflow-wrap:anywhere]">{booking.dropoffLabel}</h3>
        <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">From {booking.pickupLabel}</p>
      </div>
    </div>
    {!hasPaymentSummary && booking.status !== "CANCELLED" && <div className="flex flex-wrap items-center justify-between gap-2">
      {!hasFeedback && <StatusBadge status={booking.status} type={booking.type} />}
      <span className="text-base font-semibold tabular-nums">{formatPeso(cashDueForBooking(booking.totalFare, booking.rewardDiscount))}</span>
    </div>}
    {completedDelivery && online && !offlineAccess && <Button className="w-full" onClick={onDetails}>View delivery proof</Button>}
    {completedDelivery && <DeliveryReceipt key={booking.id} bookingId={booking.id} />}
    <BookingWaitStatus key={booking.id} booking={booking} updatesPaused={updatesPaused} readOnly={offlineAccess} onCancelled={onCancelled} onUpdated={onUpdated} showPayment showAccepted />
    {!["DELIVERED", "CANCELLED"].includes(booking.status) && online && !offlineAccess && <Button className="min-h-12 w-full" onClick={onDetails}>Track booking</Button>}
    <div className="flex flex-wrap gap-2">{["DELIVERED", "CANCELLED"].includes(booking.status) && <Button className="min-h-12" size="sm" variant="outline" onClick={onRepeat}>Book again</Button>}{["DELIVERED", "CANCELLED"].includes(booking.status) && !completedDelivery && booking.riderId && online && !offlineAccess && <Button className="min-h-12" size="sm" variant="outline" onClick={onDetails}>View route</Button>}</div>
    <BookingActions booking={booking} hidePayment={hasPaymentSummary} />
  </div>;
}
