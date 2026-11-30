"use client";
import { startBookingTiming } from '@/lib/booking-client-timing';
import { savedMutation } from '@/lib/booking-mutation-client';

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatPeso } from "@/lib/customer-booking-ui";
import { readFareSnapshot } from "@/lib/fare-policy";
import type { BookingType } from "@/lib/constants";
import { PAYMENT_METHOD_LABEL, canCorrectCustomerCash, cashConfirmationAvailable, cashDueForBooking, confirmationsMatch, customerPaymentVisible, isDemoPayment, rewardCoversFare, type PaymentMethod, type PaymentStatus } from "@/lib/payment-policy";

type CustomerPayment = {
  fareBreakdown?: unknown;
  rewardDiscount?: number;
  rewardStamps?: number | null;
  type?: string; dropoffReachedAt?: string | null; customerDropoffConfirmedAt?: string | null; paymentMethod: PaymentMethod; paymentStatus: PaymentStatus; status: string; totalFare: number;
  customerPaidAmount: number | null; riderReceivedAmount: number | null;
  customerPaidAt: string | null; riderReceivedAt: string | null; paidAt: string | null; paymentReference: string | null;
};

/** Customer-facing payment details. Rider earnings and payout records stay in the rider app. */
export function CustomerPaymentCard({ bookingId, readOnly = false, type = "DELIVERY", onPaymentStatus }: { bookingId: string; readOnly?: boolean; type?: BookingType; onPaymentStatus?: (status: string) => void }) {
  const person = type === "RIDE" ? "driver" : "rider";
  const [booking, setBooking] = useState<CustomerPayment | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState(0);
  const pending = useRef(false);
  const version = useRef(0);

  useEffect(() => { onPaymentStatus?.(booking?.paymentStatus ?? ""); }, [booking?.paymentStatus, onPaymentStatus]);

  useEffect(() => {
    if (readOnly) return;
    const controller = new AbortController();
    let refreshing = false;
    async function refresh() {
      if (document.hidden || !navigator.onLine || pending.current || refreshing) return;
      refreshing = true;
      const requestVersion = version.current;
      try {
        const response = await fetch(`/api/bookings/${bookingId}/payment`, { cache: "no-store", signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Payment details unavailable.");
        if (!controller.signal.aborted && !pending.current && requestVersion === version.current) {
          setBooking(data.booking); setError("");
        }
      } catch (failure) { if (!controller.signal.aborted && requestVersion === version.current) setError(failure instanceof Error ? failure.message : "Payment details unavailable."); }
      finally { refreshing = false; }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 3000);
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    return () => { controller.abort(); clearInterval(timer); window.removeEventListener("online", refresh); window.removeEventListener("focus", refresh); };
  }, [bookingId, readOnly, retry]);

  if (booking && !customerPaymentVisible(booking.type ?? type, booking.status, booking.customerDropoffConfirmedAt)) return null;
  if (readOnly) return <p className="text-sm text-muted-foreground">Reconnect to view payment details.</p>;
  const demo = !!booking && isDemoPayment(booking.paymentMethod);
  const cashDue = booking ? cashDueForBooking(booking.totalFare, booking.rewardDiscount) : 0;
  const isCovered = !!booking && rewardCoversFare(booking);
  const canCheckout = demo && booking && ["PENDING", "MATCHED", "ACCEPTED"].includes(booking.status) && !["PAID", "REFUNDED"].includes(booking.paymentStatus);
  const collectionAvailable = booking && cashConfirmationAvailable(booking.type ?? type, booking.status, booking.dropoffReachedAt);
  const canCorrect = booking && canCorrectCustomerCash({ ...booking, type: booking.type ?? type });
  const canConfirm = booking && booking.paymentMethod === "CASH" && !isCovered && collectionAvailable && (!booking.customerPaidAt || canCorrect) && booking.paymentStatus !== "REFUNDED";
  const mismatch = booking && booking.paymentMethod === "CASH" && booking.paymentStatus === "PENDING" && booking.customerPaidAmount !== null && booking.riderReceivedAmount !== null && !confirmationsMatch(booking.customerPaidAmount, booking.riderReceivedAmount, cashDue);
  const savedFare = booking ? readFareSnapshot(booking.fareBreakdown, booking.totalFare) : null;
  const paymentLabel = !booking ? "Loading…" : booking.paymentStatus === "PAID" ? "Paid" : booking.paymentStatus === "REFUNDED" ? "Refunded" : booking.paymentStatus === "FAILED" ? "Payment failed" : mismatch ? "Needs review" : booking.customerPaidAt ? `You confirmed payment. Waiting for your ${person} to confirm receipt.` : booking.status === "CANCELLED" ? "Booking cancelled" : booking.paymentMethod === "CASH" && type === "DELIVERY" && !collectionAvailable ? "Pay at drop-off. Waiting for the rider to confirm arrival." : booking.paymentStatus === "PENDING" ? "Payment confirmation is pending" : booking.paymentMethod === "CASH" ? `Pay your ${person} in cash` : "Payment needed";

  return <section className="space-y-3 rounded-xl border p-4 text-sm" aria-label="Payment">
    <div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">{isCovered ? "Fetch-It reward" : booking ? PAYMENT_METHOD_LABEL[booking.paymentMethod] + (demo ? " (simulated)" : "") : "Payment"}</h3>{booking && <strong>{formatPeso(cashDue)}</strong>}</div>
    {savedFare && <dl className="space-y-1"><div className="flex justify-between gap-3"><dt>Transport fare</dt><dd>{formatPeso(savedFare.transportFare)}</dd></div><div className="flex justify-between gap-3"><dt>Fetch-It booking fee</dt><dd>{formatPeso(savedFare.bookingFee)}</dd></div></dl>}
    {!!booking?.rewardDiscount && <p className="text-muted-foreground">Original fare {formatPeso(booking.totalFare)} · Reward −{formatPeso(booking.rewardDiscount)}</p>}
    <p className="text-muted-foreground" role="status">{isCovered && booking.paymentStatus !== "REFUNDED" ? "Covered by Fetch-It rewards. No cash due." : paymentLabel}</p>
    {demo && <p className="text-xs text-muted-foreground">Simulated payment. No money is charged.</p>}
    {booking && !demo && !isCovered && booking.paymentMethod === "CASH" && <dl className="space-y-2 rounded-lg bg-muted/40 p-3"><div className="flex flex-wrap justify-between gap-2"><dt>Your cash confirmation</dt><dd className="font-medium">{booking.customerPaidAt ? formatPeso(Number(booking.customerPaidAmount)) + " confirmed" : "Not confirmed"}</dd></div><div className="flex flex-wrap justify-between gap-2"><dt>{type === "RIDE" ? "Driver" : "Rider"} cash confirmation</dt><dd className="font-medium">{booking.riderReceivedAt ? formatPeso(Number(booking.riderReceivedAmount)) + " received" : "Waiting for confirmation"}</dd></div></dl>}
    {booking?.paidAt && <p className="text-xs text-muted-foreground">Paid {new Date(booking.paidAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" })} (PH time)</p>}
    {booking?.paymentReference && <p className="break-all text-xs text-muted-foreground">Payment reference: {booking.paymentReference}</p>}
    {mismatch && !canCorrect && <p role="alert" className="text-amber-800 dark:text-amber-200">Cash amounts don’t match. Contact support.</p>}
    {canCheckout && <Button size="sm" disabled={busy} onClick={async () => {
      if (pending.current) return;
      pending.current = true; version.current++; setBusy(true); setError("");
      try {
        const response = await fetch(`/api/bookings/${bookingId}/demo-checkout`, { method: "POST" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Payment could not be opened.");
        window.location.assign(data.checkoutUrl);
      } catch (failure) { setError(failure instanceof Error ? failure.message : "Reconnect to open payment."); }
      finally { pending.current = false; setBusy(false); }
    }}>{busy ? "Opening…" : "Continue to payment"}</Button>}
    {canConfirm && !confirmOpen && <Button type="button" variant="outline" size="sm" onClick={() => setConfirmOpen(true)}>{canCorrect ? "Correct cash confirmation" : "Confirm cash payment"}</Button>}
    {canConfirm && confirmOpen && <form className="space-y-3 border-t pt-3" onSubmit={async event => {
      event.preventDefault();
      if (pending.current) return;
      if (!navigator.onLine) { setError("Reconnect to confirm payment."); return; }
      pending.current = true; version.current++; setBusy(true); setError(""); setNotice("");
      const timing = startBookingTiming('cash_payment');
      let outcome: 'confirmed' | 'recovered' | 'failed' | 'uncertain' = 'uncertain';
      let uncertain = true;
      try {
        const response = await fetch(`/api/bookings/${bookingId}/payment`, { method: "POST", headers: { "Content-Type": "application/json", ...timing.headers }, signal: AbortSignal.timeout(15000), body: "{}" });
        timing.response(response); uncertain = response.ok || response.status >= 500;
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Couldn’t confirm payment.");
        if (!data.booking) throw new Error('Couldn’t verify the saved confirmation.');
        outcome = 'confirmed'; setBooking(data.booking); setConfirmOpen(false);
      } catch (failure) {
        if (uncertain) {
          setNotice('Checking saved payment…');
          const saved = await savedMutation<{ booking: CustomerPayment }>(`/api/bookings/${bookingId}/payment`, state => !!state.booking?.customerPaidAt && Math.round(Number(state.booking.customerPaidAmount) * 100) === Math.round(cashDue * 100));
          if (saved) { outcome = 'recovered'; setBooking(saved.booking); setConfirmOpen(false); setNotice(""); return; }
        }
        outcome = uncertain ? 'uncertain' : 'failed'; setNotice(''); setError(uncertain ? 'Couldn’t verify payment. Check again before retrying.' : failure instanceof Error ? failure.message : 'Couldn’t confirm payment.');
      }
      finally { pending.current = false; setBusy(false); timing.finish(outcome); }
    }}>
      <div className="flex flex-wrap gap-2"><Button type="submit" size="sm" disabled={busy}>{busy ? "Confirming…" : `I paid ${formatPeso(cashDue)}`}</Button><Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmOpen(false)}>Not yet</Button></div>
    </form>}
    {notice && <p role="status">{notice}</p>}
    {error && <div className="space-y-2"><p role="alert" className="text-destructive">{error}</p><Button type="button" size="sm" variant="outline" onClick={() => setRetry(previous => previous + 1)}>Retry payment details</Button></div>}
  </section>;
}
