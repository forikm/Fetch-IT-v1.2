"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Car, MessageCircle, Package } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { useAppStore } from "@/lib/store";
import { readCustomerBooking } from "@/lib/offline-bookings";
import { readSnapshot } from "@/lib/offline-data";
import { useBookingUpdates } from "@/hooks/use-booking-updates";
import { useCompletedBookingRatings } from "@/hooks/use-completed-booking-ratings";
import { BookingActions } from "../shared/booking-actions";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { CustomerAppShell } from "../shared/customer-app-shell";
import { StatusBadge } from "../shared/status-badge";
import { RequestError } from "../shared/request-error";
import type { Booking } from "./customer-dashboard";
import { CustomerHome } from "./customer-home";
import motionStyles from "./customer-shell.module.css";

export function ModeSelect() {
  const user = useAppStore(s => s.user);
  const userId = user?.id ?? "";
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const online = useOnlineStatus();
  const offlineAccess = useAppStore(s => s.offlineAccess);
  const { ratingBooking, observeRatings, dismissRating } = useCompletedBookingRatings();
  const request = useRef(0);
  const load = useCallback(async () => {
    const sequence = ++request.current;
    const path = "/api/bookings?filter=active";
    const saved = readSnapshot<{ bookings: Booking[] }>(userId, path);
    if (saved && Array.isArray(saved.data.bookings)) {
      setBookings(saved.data.bookings);
      setSavedAt(saved.savedAt);
      setLoading(false);
    }
    setError("");
    try {
      const result = await readCustomerBooking<{ bookings: Booking[] }>(userId, path);
      if (sequence !== request.current) return;
      if (!Array.isArray(result.data.bookings)) throw new Error("Bookings unavailable");
      observeRatings(result.data.bookings); setBookings(result.data.bookings); setSavedAt(result.cached ? result.savedAt : null); setError("");
    } catch {
      if (sequence === request.current) {
        setSavedAt(null);
        setBookings([]);
        setError("Your active bookings couldn’t load.");
      }
    }
    finally { if (sequence === request.current) setLoading(false); }
  }, [userId, observeRatings]);
  useEffect(() => { let cancelled = false; queueMicrotask(() => { if (!cancelled) void load(); }); const reconnect = () => { void load(); }; window.addEventListener("online", reconnect); return () => { cancelled = true; request.current++; window.removeEventListener("online", reconnect); }; }, [load]);
  const { offline } = useBookingUpdates<Booking>(userId, "ALL", updates => { request.current++; observeRatings(updates); setBookings(updates.filter(booking => !["DELIVERED", "CANCELLED"].includes(booking.status))); setSavedAt(null); setLoading(false); setError(""); });
  const supportLabel = online ? "Message support" : "Open offline support";
  const supportIcon = <MessageCircle aria-hidden="true" className="size-6" />;
  const supportLink = online
    ? <Link href="/help?message=1" aria-label={supportLabel} title={supportLabel}>{supportIcon}</Link>
    : <a href="/help" aria-label={supportLabel} title={supportLabel}>{supportIcon}</a>;
  const activeBookings = bookings.length > 0 || !!error;

  return <CustomerAppShell selected="home" title="Home">
    <div className="space-y-6 sm:pb-16">
      <section aria-labelledby={activeBookings ? "active-heading" : undefined} aria-label={activeBookings ? undefined : "Support"} className={activeBookings ? "space-y-3" : "flex justify-end sm:hidden"}>
        <div className="flex w-full items-center justify-between gap-3">
          {activeBookings && <h2 id="active-heading" className="text-lg font-semibold">Track a booking</h2>}
          <Button asChild size="icon" className="ml-auto size-12 shrink-0 rounded-full sm:hidden">
            {supportLink}
          </Button>
        </div>
        {activeBookings && <>
          {(savedAt || offline || !online) && <p role="status" className="text-sm text-muted-foreground">{savedAt ? "Saved · updated " + new Date(savedAt).toLocaleString() : "Updates paused"} · {online && !offline ? "Checking for updates…" : "Reconnect for current status."}</p>}
          {loading ? <div role="status" className="animate-pulse rounded-2xl border bg-muted p-5 motion-reduce:animate-none">Loading bookings…</div> : error ? <RequestError message={error} onRetry={() => void load()} /> : bookings.slice(0, 3).map(booking => <button key={booking.id} type="button" data-service-kind={booking.type} onClick={() => useAppStore.getState().openBookingSummary(booking.id, booking.type === "RIDE" ? "ride" : "delivery", "tracking")} className={motionStyles.action + " flex w-full min-w-0 items-center gap-3 service-surface rounded-2xl border p-4 text-left focus-visible:outline-2 focus-visible:outline-ring"}>
            {booking.type === "RIDE" ? <Car aria-hidden="true" className="service-ink size-6 shrink-0" /> : <Package aria-hidden="true" className="service-ink size-6 shrink-0" />}
            <span className="sr-only">{booking.type === "RIDE" ? "Track ride" : "Track delivery"}</span>
            <span className="min-w-0 flex-1 space-y-1">
              <span className="flex flex-wrap items-center gap-2"><StatusBadge status={booking.status} type={booking.type} confirmations={booking} pickupStage={booking.pickupStage} /><span className="text-xs text-muted-foreground">{booking.refCode}</span></span>
              <span className="block [overflow-wrap:anywhere] text-base font-semibold">{booking.dropoffLabel}</span>
            </span>
            <ArrowRight data-customer-action-arrow aria-hidden="true" className="service-ink size-5 shrink-0" />
          </button>)}
        </>}
      </section>
      <CustomerHome />
    </div>
    <Button asChild size="icon" data-customer-fixed className="fixed right-[calc(1.5rem+env(safe-area-inset-right))] bottom-[calc(1.5rem+env(safe-area-inset-bottom))] z-20 hidden size-14 rounded-full border border-primary/20 shadow-lg motion-reduce:transition-none sm:inline-flex">
      {supportLink}
    </Button>
    {ratingBooking && <BookingActions key={"home-rating:" + ratingBooking.id} booking={ratingBooking} completionReminder onDismissReminder={dismissRating} readOnly={!online || offlineAccess || !!savedAt} />}
  </CustomerAppShell>;
}
