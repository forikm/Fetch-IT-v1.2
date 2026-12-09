"use client";
import { useRef, useState } from "react";
import { Check, MapPin, Route } from "lucide-react";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { useVisiblePoll } from "@/hooks/use-visible-poll";
import { customerResponse } from "@/lib/customer-request";
import type { PickupProgress as Progress, PickupStage } from "@/lib/pickup-progress";
import { Button } from "@/components/ui/button";
export function CustomerPickupProgress({ bookingId, pickupStage, compact = false, matchedBeforeAcceptance = false }: { bookingId: string; pickupStage?: PickupStage | null; compact?: boolean; matchedBeforeAcceptance?: boolean }) {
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
    return <section aria-label="Pickup status" className="space-y-2">
      <div role="status" className="flex items-start gap-2">
        <Icon aria-hidden="true" className="service-ink mt-0.5 size-4 shrink-0" />
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{compactHeading}</h2>
          {message && <p className="text-sm text-muted-foreground">{message}</p>}
          {matchedBeforeAcceptance && compactHeading === "Driver accepted" && <p className="text-xs text-muted-foreground">Driver matched ✓</p>}
        </div>
      </div>
      {error && <div role="alert" className="space-y-2 text-sm"><p>{error}</p><Button type="button" variant="outline" onClick={() => void refresh().catch(() => {})}>Retry</Button></div>}
    </section>;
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
