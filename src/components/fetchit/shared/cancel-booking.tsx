"use client";
import { useCustomerOverlayHistory } from "@/hooks/use-customer-overlay-history";
import { useEffect, useRef, useState } from "react";
import { toast } from "@/hooks/use-toast";
import type { CustomerCancellationPolicy } from "@/lib/customer-cancellation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { customerResponse } from "@/lib/customer-request";
import { formatPeso } from "@/lib/customer-booking-ui";
import type { Booking } from "../customer/customer-dashboard";
const reasons = ["Booked by mistake", "Plans changed", "Waiting too long", "Wrong pickup or destination", "My driver asked me to cancel", "Other"];
export function CancelBooking({ bookingId, readOnly, refundAmount, onCancelled }: { bookingId: string; readOnly?: boolean; refundAmount?: number; onCancelled: (booking: Partial<Booking>) => void }) {
  const online = useOnlineStatus();
  const pending = useRef(false);
  const [open, setOpen] = useState(false);
  useCustomerOverlayHistory(open, () => { if (pending.current) return false; setOpen(false); });
  const [reason, setReason] = useState("");
  const [detail, setDetail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [policy, setPolicy] = useState<CustomerCancellationPolicy | null>(null);
  const endpoint = `/api/bookings/${bookingId}/cancel`;
  useEffect(() => {
    if (!open || !online || readOnly) return;
    const request = new AbortController();
    void fetch(endpoint, { signal: request.signal })
      .then(response => customerResponse<{ cancellationPolicy: CustomerCancellationPolicy | null }>(response, "Couldn’t check cancellation history."))
      .then(result => { if (!request.signal.aborted) setPolicy(result.cancellationPolicy); })
      .catch(() => {});
    return () => request.abort();
  }, [endpoint, online, open, readOnly]);
  return <>
    <Button size="sm" variant="outline" disabled={readOnly || !online} className="min-h-12" onClick={() => { setError(""); setPolicy(null); setOpen(true); }}>Cancel booking</Button>
    <Dialog open={open} onOpenChange={value => { if (!pending.current) setOpen(value); }}>
      <DialogContent><DialogHeader><DialogTitle>Cancel this booking?</DialogTitle><DialogDescription>{refundAmount === undefined ? "Any assigned driver or rider will be notified." : `${formatPeso(refundAmount)} simulated refund. No money was charged.`}</DialogDescription></DialogHeader>
        <form className="space-y-4" onSubmit={async event => {
          event.preventDefault();
          if (pending.current || readOnly || !online) return;
          pending.current = true; setBusy(true); setError("");
          try {
            const result = await customerResponse<{ booking: Partial<Booking>; cancellationPolicy?: CustomerCancellationPolicy | null }>(await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: reason === "Other" ? detail.trim() : reason }) }), "Couldn’t cancel. Try again.");
            const cancellation = result.cancellationPolicy;
            if (cancellation?.pausedUntil) {
              toast({ variant: "paused", title: "New bookings paused", description: "You can book again when the 30-minute pause ends.", duration: 9000, priority: "high" });
            } else if (cancellation?.consecutiveCancellations === 2) {
              toast({ variant: "warning", title: "Two accepted bookings cancelled", description: "One more in a row pauses new bookings for 30 minutes.", duration: 9000, priority: "high" });
            }
            setOpen(false); onCancelled(result.booking);
          } catch (error) { setError(error instanceof Error ? error.message : "Cancellation failed."); }
          finally { pending.current = false; setBusy(false); }
        }}>
          {policy?.consecutiveCancellations === 2 && <p role="status" className="rounded-lg border border-amber-500 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-600 dark:bg-amber-950 dark:text-amber-100">Cancelling this booking will pause new bookings for 30 minutes.</p>}
          <label className="block text-sm space-y-2">Reason<select required value={reason} disabled={busy} onChange={event => setReason(event.target.value)} className="min-h-12 w-full rounded-md border border-input bg-background p-3 text-base md:text-sm focus-visible:outline-2 focus-visible:outline-ring"><option value="">Choose a reason</option>{reasons.map(value => <option key={value}>{value}</option>)}</select></label>
          {reason === "Other" && <label className="block text-sm space-y-2">Tell us why<textarea required maxLength={500} disabled={busy} value={detail} onChange={event => setDetail(event.target.value)} className="w-full rounded-md border bg-background p-3" /></label>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex flex-col gap-2 sm:flex-row"><Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>Keep booking</Button><Button type="submit" variant="destructive" disabled={busy || !online || !reason || (reason === "Other" && !detail.trim())}>{busy ? "Cancelling…" : "Confirm cancellation"}</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}
