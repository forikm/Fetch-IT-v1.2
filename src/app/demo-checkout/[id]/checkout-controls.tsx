"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DiscardDraftDialog } from "@/components/fetchit/customer/discard-draft-dialog";
import { closeCheckout } from "@/lib/customer-checkout-client";

export async function clearPaidCheckout(customerId: string, bookingType: string, draftId: string, clearDetails = false) {
  // Clear only the saved request for this booking, including on a hosted checkout return.
  try {
    const storageKey = `fetchit:${customerId}:${bookingType === "RIDE" ? "ride-booking-submission" : "delivery-booking-submission"}`;
    const saved = localStorage.getItem(storageKey);
    const key = JSON.parse(saved ?? "null")?.key;
    if (typeof key !== "string") return;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([customerId, key])));
    const id = `booking_${Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("")}`;
    if (id !== draftId || localStorage.getItem(storageKey) !== saved) return;
    localStorage.removeItem(storageKey);
    if (clearDetails) {
      const keys = bookingType === "RIDE"
        ? ["ride-booking-draft", "ride-booking-voucher", "ride-payment-method"]
        : ["delivery-draft", "delivery-booking-voucher", "delivery-payment-method"];
      for (const key of keys) localStorage.removeItem(`fetchit:${customerId}:${key}`);
    }
    window.dispatchEvent(new Event("fetchit-customer-data"));
  } catch { /* Local storage cannot change the committed payment result. */ }
}

export function CheckoutDraftActions({ checkoutId, customerId, draftId, bookingType }: {
  checkoutId: string; customerId: string; draftId: string; bookingType: string;
}) {
  const running = useRef(false);
  const [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function close(removeDetails: boolean) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const { bookingId } = await closeCheckout(checkoutId);
      await clearPaidCheckout(customerId, bookingType, draftId, removeDetails || !!bookingId);
      const service = bookingType === "RIDE" ? "ride" : "delivery";
      const destination = bookingId
        ? `/?paymentBooking=${encodeURIComponent(bookingId)}&type=${bookingType}`
        : removeDetails ? "/" : `/?action=book&service=${service}&review=payment`;
      window.location.replace(destination);
    } catch (failure) {
      setError(failure instanceof Error && !["TypeError", "TimeoutError"].includes(failure.name)
        ? failure.message : "Couldn’t close the previous checkout. Try again.");
      running.current = false;
      setBusy(false);
    }
  }
  return <div className="space-y-2 border-t pt-4" aria-busy={busy}>
    <Button type="button" variant="outline" className="min-h-12 w-full" disabled={busy} onClick={() => void close(false)}>
      {busy && !discard ? "Closing checkout…" : "Change payment method"}
    </Button>
    {!discard && error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <Button type="button" variant="ghost" className="min-h-12 w-full text-destructive" disabled={busy} onClick={() => { setError(""); setDiscard(true); }}>Discard draft</Button>
    <DiscardDraftDialog open={discard} onOpenChange={open => { setError(""); setDiscard(open); }} onDiscard={() => void close(true)} busy={busy} error={error} />
  </div>;
}

export function DemoCheckoutControls({ checkoutId, amount, customerId, draftId, bookingType, retryOnly = false }: { checkoutId: string; amount: string; customerId: string; draftId: string | null; bookingType: string; retryOnly?: boolean }) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ratingRequired, setRatingRequired] = useState(false);
  const [result, setResult] = useState<"SUCCEEDED" | "FAILED" | "CANCELLED" | null>(null);
  const [returnUrl, setReturnUrl] = useState("/");
  async function pay(outcome: "SUCCEEDED" | "FAILED" | "CANCELLED") {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(""); setRatingRequired(false);
    try {
      const response = await fetch(`/api/checkouts/${checkoutId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ outcome }) });
      const data = await response.json();
      if (!response.ok) {
        setRatingRequired(data.code === "RATING_REQUIRED");
        throw new Error(data.error || "Payment could not be completed. Please retry.");
      }
      if (outcome === "SUCCEEDED" && draftId) await clearPaidCheckout(customerId, bookingType, draftId);
      setResult(outcome); setReturnUrl(data.returnUrl);
    } catch (error) { setError(error instanceof Error ? error.message : "Reconnect and retry your payment."); }
    finally { pending.current = false; setBusy(false); }
  }
  async function retry() {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(""); setRatingRequired(false);
    try {
      const response = await fetch(`/api/checkouts/${checkoutId}/retry`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) {
        setRatingRequired(data.code === "RATING_REQUIRED");
        throw new Error(data.error || "Return to Fetch-It to retry checkout.");
      }
      window.location.replace(data.checkoutUrl);
    } catch (error) { setError(error instanceof Error ? error.message : "Reconnect to retry checkout."); }
    finally { pending.current = false; setBusy(false); }
  }
  return <div className="space-y-3" aria-busy={busy}>
    {result ? <><div role="status" className="rounded-xl bg-muted p-4 text-sm">{result === "SUCCEEDED" ? <p className="flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-primary" />Simulated payment successful. Your booking is confirmed.</p> : result === "FAILED" ? "Payment unsuccessful. No booking was created." : "Payment cancelled. No booking was created."}</div>{result !== "SUCCEEDED" && <Button className="w-full" disabled={busy} onClick={() => void retry()}>Retry payment</Button>}<Link href={returnUrl} className="block rounded-xl bg-primary px-4 py-3 text-center text-sm font-semibold text-primary-foreground">{result === "SUCCEEDED" ? "View booking" : "Return to Fetch-It"}</Link></> : retryOnly ? <Button className="w-full" disabled={busy} onClick={() => void retry()}>{busy ? "Opening checkout…" : "Retry payment"}</Button> : <>
      <Button className="w-full h-12 rounded-xl" disabled={busy} onClick={() => void pay("SUCCEEDED")}>{busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Processing simulated payment…</> : `Simulate payment of ₱${amount}`}</Button>
      <Button className="w-full" variant="ghost" disabled={busy} onClick={() => void pay("CANCELLED")}>Cancel payment</Button>
      <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Simulation options</summary><Button className="mt-2" size="sm" variant="outline" disabled={busy} onClick={() => void pay("FAILED")}>Simulate unsuccessful payment</Button></details>
    </>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {ratingRequired && <Button asChild variant="outline"><Link href={bookingType === "RIDE" ? "/?action=book&service=ride" : "/?action=book&service=delivery"}>Rate your completed booking</Link></Button>}
  </div>;
}
