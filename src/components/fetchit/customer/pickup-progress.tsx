"use client";
import { useRef, useState } from "react";
import { Check, MapPin, Route } from "lucide-react";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { useVisiblePoll } from "@/hooks/use-visible-poll";
import { customerResponse } from "@/lib/customer-request";
import type { PickupProgress as Progress, PickupStage } from "@/lib/pickup-progress";
import { Button } from "@/components/ui/button";
import { BookingFeedbackCard } from "./booking-feedback-card";
export function CustomerPickupProgress({ bookingId, pickupStage, compact = false }: { bookingId: string; pickupStage?: PickupStage | null; compact?: boolean }) {
  const online = useOnlineStatus();
  const [progress, setProgress] = useState<(Progress & { etaMinutes?: number | null; etaLocationAt?: string | null }) | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  async function refresh(signal?: AbortSignal) {
    const request = ++sequence.current;
    try {
      const data = await customerResponse<{ pickupProgress: (Progress & { etaMinutes?: number | null; etaLocationAt?: string | null }) | null }>(await fetch("/api/bookings/" + encodeURIComponent(bookingId) + "/pickup-progress", { cache: "no-store", signal }), "Couldn’t check pickup. Try again.");
      if (!signal?.aborted && request === sequence.current) { setProgress(data.pickupProgress); setLoaded(true); setError(""); }
    } catch (error) { if (!signal?.aborted && request === sequence.current) setError(error instanceof Error ? error.message : "Couldn’t check pickup."); throw error; }
  }
  useVisiblePoll(bookingId + ":pickup-progress", refresh, 5000);
  const heading = loaded && !progress ? "Booking status changed" : progress?.stage === "ARRIVED" ? "Driver at pickup" : progress?.stage === "HEADING" ? "Driver heading to pickup" : "Driver accepted";
  if (compact) {
    const stage = progress?.stage ?? (!loaded ? pickupStage : null);
    const compactHeading = stage === "ARRIVED" ? "Driver at pickup" : stage === "HEADING" ? "Driver heading to pickup" : heading;
    const hasEstimate = online && !error && progress?.stage === "HEADING" && progress.etaMinutes != null;
    const message = !online ? "Reconnect for pickup updates." : error ? null : hasEstimate ? `About ${progress.etaMinutes} min to pickup` :
      !loaded && !stage ? "Checking pickup arrival…" : null;
    const Icon = stage === "ARRIVED" ? MapPin : stage === "HEADING" ? Route : Check;
    return <BookingFeedbackCard title={compactHeading} message={message} icon={Icon}>
      {hasEstimate && <details className="mt-1 text-sm text-muted-foreground">
        <summary className="min-h-12 cursor-pointer py-3">About this estimate</summary>
        <p>The estimate may change with traffic.</p>
        {progress?.at && <p>Driver update: {new Date(progress.at).toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" })} (PH time)</p>}
        {progress?.etaLocationAt && <p className="mt-2">Based on driver location at {new Date(progress.etaLocationAt).toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" })} (PH time).</p>}
      </details>}
      {error && <div role="alert" className="space-y-2 text-sm"><p>{error}</p><Button type="button" variant="outline" onClick={() => void refresh().catch(() => {})}>Retry</Button></div>}
    </BookingFeedbackCard>;
  }
  const pickupMessage = progress?.stage === "ARRIVED" ? "Check the name and plate. Share your code in person."
    : progress?.stage === "HEADING" ? null
    : loaded && !progress ? "Refresh bookings for the latest status."
    : loaded ? "Waiting for your driver to head to pickup." : "Checking pickup…";

  return <section className="space-y-2 rounded-xl border bg-primary/5 p-4" aria-label="Pickup arrival">
    <div role="status"><p className="font-semibold">{heading}</p>{pickupMessage && <p className="mt-1 text-sm text-muted-foreground">{pickupMessage}</p>}</div>
    {progress?.at && <p className="text-xs text-muted-foreground">Driver update: {new Date(progress.at).toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" })} (PH time)</p>}
    {online && !error && progress?.stage === "HEADING" && progress.etaMinutes != null ? <div className="space-y-1"><p className="text-sm font-medium">About {progress.etaMinutes} min to pickup</p><details className="text-sm text-muted-foreground"><summary className="min-h-12 cursor-pointer py-3">How this estimate works</summary><p>Traffic and waiting time aren’t included.</p>{progress.etaLocationAt && <p className="mt-2">Based on driver location at {new Date(progress.etaLocationAt).toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" })} (PH time).</p>}</details></div> : <p className="text-xs text-muted-foreground">{online ? "Pickup ETA is unavailable." : "Reconnect for a current pickup estimate."}</p>}
    {error && <div role="alert" className="space-y-2 text-sm"><p>{error}</p><Button type="button" variant="outline" onClick={() => void refresh().catch(() => {})}>Retry</Button></div>}
  </section>;
}
