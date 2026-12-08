"use client";
import { useRef, useState } from "react";
import { Check, MapPin, Route } from "lucide-react";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { useVisiblePoll } from "@/hooks/use-visible-poll";
import { customerResponse } from "@/lib/customer-request";
import type { PickupProgress as Progress, PickupStage } from "@/lib/pickup-progress";
import { Button } from "@/components/ui/button";
export function CustomerPickupProgress({ bookingId, pickupStage, compact = false }: { bookingId: string; pickupStage?: PickupStage | null; compact?: boolean }) {
  const online = useOnlineStatus();
  const [progress, setProgress] = useState<(Progress & { etaMinutes?: number | null; etaLocationAt?: string | null }) | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  async function refresh(signal?: AbortSignal) {
    const request = ++sequence.current;
    try {
      const data = await customerResponse<{ pickupProgress: (Progress & { etaMinutes?: number | null; etaLocationAt?: string | null }) | null }>(await fetch("/api/bookings/" + encodeURIComponent(bookingId) + "/pickup-progress", { cache: "no-store", signal }), "Pickup progress couldn’t load. Please retry.");
      if (!signal?.aborted && request === sequence.current) { setProgress(data.pickupProgress); setLoaded(true); setError(""); }
    } catch (error) { if (!signal?.aborted && request === sequence.current) setError(error instanceof Error ? error.message : "Pickup progress couldn’t load."); throw error; }
  }
  useVisiblePoll(bookingId + ":pickup-progress", refresh, 5000);
  const heading = loaded && !progress ? "Booking status changed" : progress?.stage === "ARRIVED" ? "Driver reports arrival at pickup" : progress?.stage === "HEADING" ? "Driver heading to pickup" : "Driver accepted";
  if (compact) {
    const stage = progress?.stage ?? (!loaded ? pickupStage : null);
    const compactHeading = stage === "ARRIVED" ? "Driver at pickup" : stage === "HEADING" ? "Driver heading to pickup" : heading;
    const hasEstimate = online && !error && progress?.stage === "HEADING" && progress.etaMinutes != null;
    const message = !online ? "Reconnect for pickup updates." : error ? null : hasEstimate ? `About ${progress.etaMinutes} min to pickup` :
      !loaded && !stage ? "Checking pickup arrival…" : null;
    const Icon = stage === "ARRIVED" ? MapPin : stage === "HEADING" ? Route : Check;
    return <section aria-label="Pickup arrival" className="service-surface rounded-2xl border p-3.5">
      <div className="flex items-center gap-3" role="status" aria-atomic="true">
        <span className="service-ink grid size-10 shrink-0 place-items-center rounded-full bg-primary/10"><Icon className="size-5" aria-hidden="true" /></span>
        <div className="min-w-0">
          <h3 className="text-lg leading-tight font-semibold">{compactHeading}</h3>
          {message && <p className="mt-0.5 text-sm text-muted-foreground">{message}</p>}
        </div>
      </div>
      {hasEstimate && <details className="mt-1 text-sm text-muted-foreground">
        <summary className="min-h-12 cursor-pointer py-3">About this estimate</summary>
        <p>Based on distance and vehicle speed. Traffic and waiting may change it.</p>
        {progress?.at && <p>Driver update: {new Date(progress.at).toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" })} (PH time)</p>}
        {progress?.etaLocationAt && <p className="mt-2">Based on driver location at {new Date(progress.etaLocationAt).toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" })} (PH time).</p>}
      </details>}
      {error && <div role="alert" className="space-y-2 text-sm"><p>{error}</p><Button type="button" variant="outline" onClick={() => void refresh().catch(() => {})}>Retry pickup progress</Button></div>}
    </section>;
  }
  return <section className="space-y-2 rounded-xl border bg-primary/5 p-4" aria-label="Pickup arrival">
    <div role="status"><p className="font-semibold">{heading}</p><p className="mt-1 text-sm text-muted-foreground">{progress?.stage === "ARRIVED" ? "Check the driver’s name and plate. Share your pickup code only when you meet, before boarding." : progress?.stage === "HEADING" ? "Your driver confirmed they’re heading to your pickup point." : loaded && !progress ? "Your booking status has changed. Refresh bookings for the latest details." : loaded ? "Waiting for your driver to confirm they’re heading to pickup." : "Checking your driver’s pickup progress…"}</p></div>
    {progress?.at && <p className="text-xs text-muted-foreground">Driver update: {new Date(progress.at).toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" })} (PH time)</p>}
    {online && !error && progress?.stage === "HEADING" && progress.etaMinutes != null ? <div className="space-y-1"><p className="text-sm font-medium">Estimated pickup arrival: about {progress.etaMinutes} min</p><details className="text-sm text-muted-foreground"><summary className="min-h-12 cursor-pointer py-3">How this estimate works</summary><p>Approximate distance and vehicle-speed estimate. Traffic and waiting time are not included.</p>{progress.etaLocationAt && <p className="mt-2">Based on driver location at {new Date(progress.etaLocationAt).toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" })} (PH time).</p>}</details></div> : <p className="text-xs text-muted-foreground">{online ? "Pickup ETA is unavailable." : "Reconnect for a current pickup estimate."} Estimated trip duration is the travel time from pickup to drop-off.</p>}
    {error && <div role="alert" className="space-y-2 text-sm"><p>{error}</p><Button type="button" variant="outline" onClick={() => void refresh().catch(() => {})}>Retry pickup progress</Button></div>}
  </section>;
}
