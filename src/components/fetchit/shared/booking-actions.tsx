"use client";

import { useCallback, useState, type ReactNode } from "react";
import { ChevronDown, MessageCircle, Star } from "lucide-react";
import { useCustomerOverlayHistory } from "@/hooks/use-customer-overlay-history";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { useAppStore } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { customerResponse } from "@/lib/customer-request";
import { BookingRatingForm } from "./booking-rating-form";
import { SupportCenter } from "./support-center";
import { CustomerPaymentCard } from "./customer-payment-card";
import { cashDueForBooking, customerPaymentVisible, type PaymentStatus } from "@/lib/payment-policy";
import { formatPeso } from "@/lib/customer-booking-ui";

export function BookingActions({ booking, readOnly = false, completionReminder = false, onDismissReminder, hidePayment = false, completedDelivery }: {
  completedDelivery?: { receipt: ReactNode; details: ReactNode };
  readOnly?: boolean;
  hidePayment?: boolean;
  completionReminder?: boolean;
  onDismissReminder?: () => void;
  booking: { id: string; refCode: string; type?: "RIDE" | "DELIVERY"; status: string; riderId: string | null; rider?: { name: string } | null; customerDropoffConfirmedAt?: string | null; paymentStatus?: PaymentStatus; totalFare?: number; rewardDiscount?: number };
}) {
  const online = useOnlineStatus();
  const offlineAccess = useAppStore(state => state.offlineAccess);
  const unavailable = readOnly || !online || offlineAccess;
  const rateRider = "Rate " + (booking.rider?.name.trim() || (booking.type === "RIDE" ? "your driver" : "your rider"));
  const ratingService = booking.type === "RIDE" ? "Passenger ride" : booking.type === "DELIVERY" ? "Delivery" : null;
  const showPayment = !hidePayment && customerPaymentVisible(booking.type, booking.status, booking.customerDropoffConfirmedAt);
  const [paymentStatus, setPaymentStatus] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"review" | "help" | null>(null);
  const [rated, setRated] = useState(false);
  const [receiptError, setReceiptError] = useState("");
  const [downloading, setDownloading] = useState(false);
  const markRated = useCallback(() => setRated(true), []);
  function closeDialog() {
    setDialog(null);
    if (rated) onDismissReminder?.();
  }
  useCustomerOverlayHistory(!!dialog, closeDialog);

  async function downloadReceipt() {
    setDownloading(true);
    setReceiptError("");
    try {
      const response = await fetch("/api/bookings/" + booking.id + "/receipt", { cache: "no-store" });
      if (!response.ok) { await customerResponse(response, "Couldn’t download receipt. Try again."); return; }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "fetchit-" + booking.refCode + ".pdf";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setReceiptError("Couldn’t download receipt. Try again.");
    } finally {
      setDownloading(false);
    }
  }

  const paymentCard = showPayment && <CustomerPaymentCard key={booking.id} bookingId={booking.id} type={booking.type} readOnly={unavailable} onPaymentStatus={setPaymentStatus} />;
  const receiptButton = showPayment && paymentStatus === "PAID" && <Button type="button" size="sm" variant={completedDelivery ? "outline" : "ghost"} disabled={unavailable || downloading} onClick={() => void downloadReceipt()}>
    {downloading ? "Downloading receipt…" : receiptError ? "Retry receipt download" : "Download PDF receipt"}
  </Button>;
  const receiptStatus = paymentStatus || booking.paymentStatus;
  const paymentSummary = receiptStatus === "PAID"
    ? booking.totalFare === undefined ? "Paid" : `${formatPeso(cashDueForBooking(booking.totalFare, booking.rewardDiscount))} paid`
    : receiptStatus === "REFUNDED" ? "Refunded" : receiptStatus === "PENDING" ? "Pending" : receiptStatus === "UNPAID" ? "Unpaid" : receiptStatus === "FAILED" ? "Payment failed" : null;
  const ratingButton = (completionReminder || (booking.status === "DELIVERED" && booking.riderId)) && (
    <Button
      type="button"
      size="sm"
      variant={booking.type ? "default" : completionReminder ? "outline" : "ghost"}
      data-service-kind={booking.type}
      className={completedDelivery ? "service-primary min-h-12 flex-1 text-sm" : booking.type ? "service-primary" : undefined}
      disabled={unavailable}
      onClick={() => setDialog("review")}
    >
      {completedDelivery ? <><Star aria-hidden="true" />Rate your rider</> : rateRider}
    </Button>
  );
  const helpButton = (
    <Button type="button" size="sm" variant={completedDelivery ? "secondary" : "ghost"} className={completedDelivery ? "customer-theme-secondary min-h-12 flex-1 border text-sm" : undefined} disabled={unavailable} onClick={() => setDialog("help")}>
      {completedDelivery && <MessageCircle aria-hidden="true" />}Get help
    </Button>
  );

  return <>
    {completionReminder ? <section data-service-kind={booking.type} className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 ${booking.type ? "service-surface" : ""}`}>
      <p className={`text-sm font-medium ${booking.type ? "service-ink" : ""}`}>How was your {booking.type === "RIDE" ? "ride" : "delivery"}?</p>
      <div className="flex flex-wrap gap-2">
        {booking.type === "DELIVERY" && <Button type="button" variant="outline" disabled={unavailable} onClick={() => useAppStore.getState().openBookingSummary(booking.id, "delivery")}>Review delivery</Button>}
        {ratingButton}
        {onDismissReminder && <Button type="button" variant="ghost" onClick={onDismissReminder}>Dismiss</Button>}
      </div>
    </section> : completedDelivery ? <>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-6">
        {completedDelivery.receipt}
        <div className="overflow-hidden rounded-2xl border bg-card">
          {completedDelivery.details}
          {showPayment && <details className="group">
            <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
              <span className="flex-1">Payment &amp; receipt</span>
              {paymentSummary && <span className="text-right font-normal text-muted-foreground">{paymentSummary}</span>}
              <ChevronDown className="size-4 shrink-0 text-muted-foreground group-open:rotate-180" aria-hidden="true" />
            </summary>
            <div className="space-y-3 px-4 pb-4">
              {paymentCard}
              {receiptButton}
              {receiptError && <p role="alert" className="text-xs text-destructive">{receiptError}</p>}
            </div>
          </details>}
        </div>
      </div>
      <footer className="flex shrink-0 gap-2 border-t bg-background px-4 py-3 sm:px-6">{ratingButton}{helpButton}</footer>
    </> : <>
      {paymentCard}
      <div className="flex flex-wrap gap-2 border-t pt-2">{receiptButton}{ratingButton}{helpButton}</div>
      {receiptError && <p role="alert" className="text-xs text-destructive">{receiptError}</p>}
    </>}
    <Dialog open={!!dialog} onOpenChange={open => { if (!open) closeDialog(); }}>
      <DialogContent data-service-kind={dialog === "review" ? booking.type : undefined} className={`sm:max-w-lg max-h-[90vh] overflow-y-auto ${dialog === "review" && booking.type ? "service-surface" : ""}`}>
        <DialogHeader>
          <DialogTitle>{dialog === "review" ? rateRider : "Booking help"}</DialogTitle>
          <DialogDescription>{dialog === "review" && ratingService ? `${ratingService} · ${booking.refCode}` : booking.refCode}</DialogDescription>
        </DialogHeader>
        {dialog === "review" && <BookingRatingForm key={booking.id} bookingId={booking.id} service={booking.type} unavailable={unavailable} onRated={markRated} />}
        {dialog === "review" && rated && <Button type="button" variant="outline" onClick={closeDialog}>Done</Button>}
        {dialog === "help" && <SupportCenter key={booking.id} booking={booking} />}
      </DialogContent>
    </Dialog>
  </>;
}
