"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CalendarClock, Car, CircleCheck, Search, Undo2, Wallet } from "lucide-react";
import { BookingFeedbackCard } from "./booking-feedback-card";
import styles from "./booking-feedback.module.css";
import { formatPeso } from "@/lib/customer-booking-ui";
import { CancelBooking } from "../shared/cancel-booking";
import { Button } from "@/components/ui/button";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { useAppStore } from "@/lib/store";
import { formatPickupSchedule } from "@/lib/pickup-schedule";
import { bookingPaymentFeedback, bookingWaitFeedback, cancelledBookingFeedback, isAwaitingAcceptance, type WaitingBooking } from "@/lib/booking-wait";
import type { Booking } from "./customer-dashboard";

export function BookingWaitStatus({ booking, updatesPaused = false, onUpdated, onCancelled, readOnly = false, showPayment = false, showAccepted = false }: {
  booking: WaitingBooking;
  updatesPaused?: boolean;
  readOnly?: boolean;
  showPayment?: boolean;
  showAccepted?: boolean;
  onCancelled?: () => void;
  onUpdated: (update: Partial<Booking>) => void;
}) {
  const online = useOnlineStatus();
  const offlineAccess = useAppStore(state => state.offlineAccess);
  const [now, setNow] = useState(Date.now);
  const [acknowledgedRelease, setAcknowledgedRelease] = useState<string | null>(null);
  const feedback = bookingWaitFeedback(booking, now);
  const waiting = isAwaitingAcceptance(booking.status);
  const ended = cancelledBookingFeedback(booking);
  const payment = bookingPaymentFeedback(booking);
  const refundAvailable = payment?.kind === "online" && booking.paymentStatus === "PAID" && booking.totalFare !== undefined;
  const accepted = showAccepted && booking.status === "ACCEPTED";
  const person = booking.type === "RIDE" ? "driver" : "rider";
  useEffect(() => {
    if (!waiting) return;
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, 30_000);
    window.addEventListener("focus", tick);
    return () => { clearInterval(timer); window.removeEventListener("focus", tick); };
  }, [booking.id, waiting]);
  const paused = !online || offlineAccess || updatesPaused;
  const replacement = feedback?.kind === "replacement";
  const showReplacementChoice = replacement && acknowledgedRelease !== booking.riderReleasedAt && !paused;
  const title = replacement && !showReplacementChoice ? `Finding another ${person}` : feedback?.title;
  const totalFare = booking.totalFare;
  const showPaymentCard = showPayment && payment && totalFare !== undefined &&
    (waiting || booking.status === "ACCEPTED" || !!ended);
  const actions = feedback && (onCancelled || showReplacementChoice) && <div className={`${styles.actions} grid gap-2 ${showPayment ? "[&>button]:w-full" : "sm:flex sm:flex-wrap"}`}>
    {showReplacementChoice && <Button type="button" className="min-h-12" onClick={() => setAcknowledgedRelease(booking.riderReleasedAt ?? null)}>Keep looking</Button>}
    {onCancelled && <CancelBooking bookingId={booking.id} readOnly={readOnly || offlineAccess} refundAmount={refundAvailable ? totalFare : undefined} onCancelled={update => { onUpdated(update); onCancelled(); }} />}
  </div>;

  if (!feedback && !accepted && !(ended && showPayment) && !showPaymentCard) return null;

  return <>
    {feedback && <BookingFeedbackCard
      title={title ?? feedback.title}
      label={paused ? "Updates paused" : undefined}
      message={paused ? "Reconnect for updates." : replacement && !showReplacementChoice
        ? refundAvailable ? "Your payment stays with this booking." : null
        : showReplacementChoice && refundAvailable ? "Your payment stays if you keep looking." : feedback.message}
      icon={feedback.kind === "offered" ? Car : feedback.kind === "scheduled" ? CalendarClock : showReplacementChoice ? AlertTriangle : Search}
      tone={showReplacementChoice ? "warning" : undefined}
      searching={!paused && feedback.kind !== "scheduled" && feedback.kind !== "offered" && feedback.kind !== "no-match" && !showReplacementChoice}
    >
      {feedback.kind === "scheduled" && booking.scheduledAt && <p className="text-xs text-muted-foreground">{formatPickupSchedule(booking.scheduledAt)} (PH time)</p>}
      {!paused && "deadline" in feedback && <p className="text-xs text-muted-foreground">{feedback.deadline}</p>}
      {!showPayment && actions}
    </BookingFeedbackCard>}
    {accepted && <BookingFeedbackCard title={booking.type === "RIDE" ? "Driver accepted" : "Rider accepted"} icon={CircleCheck}
      label={booking.matchedBeforeAcceptance ? (booking.type === "RIDE" ? "Driver matched ✓" : "Rider matched ✓") : undefined} />}
    {ended && showPayment && <BookingFeedbackCard title={ended.title} message={ended.message} icon={ended.refunded ? Undo2 : AlertTriangle} tone={ended.refunded ? undefined : "warning"}>
      {payment && <div className="space-y-1 border-t pt-3 text-sm">
        {payment.kind === "cash" ? <p className="font-medium">{payment.label}</p> : <>
          <p className="flex flex-wrap justify-between gap-x-3 gap-y-1">
            <span className="font-medium">{payment.label}</span>
            <span>{totalFare !== undefined && formatPeso(totalFare) + " · "}{payment.method}</span>
          </p>
          <p className="text-xs text-muted-foreground">No money was charged.</p>
        </>}
      </div>}
    </BookingFeedbackCard>}
    {showPaymentCard && !ended && <section aria-label="Booking payment" className={`${styles.card} space-y-2.5`}>
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="flex items-center gap-2 text-sm font-semibold"><Wallet className="size-4" aria-hidden="true" /> Payment</h3><strong className="text-xl font-semibold tabular-nums">{formatPeso(totalFare)}</strong></div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-sm"><span className={payment.kind === "online" ? `${styles.paid} font-medium` : "font-medium"}>{payment.label}</span><span className="text-muted-foreground">{payment.method}</span></div>
    </section>}
    {showPayment && actions}
  </>;
}
