"use client";
import { startBookingTiming } from "@/lib/booking-client-timing";
import { useCustomerOverlayHistory } from "@/hooks/use-customer-overlay-history";
import { CustomerAppShell } from "../shared/customer-app-shell";
import { loadLeaflet } from "@/lib/customer-map";
import { reverseGeocode } from "@/lib/geoapify";
import { RiderProfile } from "../shared/rider-profile";

import { BookingHistoryRow } from "../shared/booking-history-row";
import { BookingWaitStatus } from "./booking-wait-status";
import { DeliveryReceipt } from "./delivery-receipt";
import { BookingRatingGate } from "./booking-rating-gate";
import { bookingPaymentFeedback, isAwaitingAcceptance, mergeBookingUpdate } from "@/lib/booking-wait";
import type { PaymentStatus } from "@/lib/payment-policy";
import type { PickupStage } from "@/lib/pickup-progress";
import { isActiveBooking } from "@/lib/booking-status-query";
import type { RideBookingConflict } from "@/lib/active-passenger-ride";
import { BookingSummary } from "../shared/booking-summary";
import { BookingTimeline } from "../shared/booking-timeline";
import { CustomerBookingCard } from "./customer-booking-card";
import { customerStatusLabel, formatPeso, locationUpdateLabel, routeTimeLabel } from "@/lib/customer-booking-ui";
import { BookingEmptyState } from "./booking-empty-state";
import { BookingToolbar } from "./booking-toolbar";
import { SlowRequestFeedback } from "../shared/slow-request-feedback";
import { HistoryFilters, emptyHistoryFilter } from "../shared/history-filters";
import { useTrackingUpdates } from "@/hooks/use-tracking-updates";
import { useRideLocation } from "@/hooks/use-ride-location";
import { useBookingRouteChange } from "@/hooks/use-booking-route-change";
import { routeChangeLeg } from "@/lib/route-change-types";
import { RouteChangeRequest } from "./route-change-request";
import { useCompletedBookingRatings } from "@/hooks/use-completed-booking-ratings";
import { BookingActions } from "../shared/booking-actions";
import { useBookingUpdates } from "@/hooks/use-booking-updates";
import { CUSTOMER_BOOKING_REFRESH } from "@/hooks/use-visible-poll";
import { SavedPlaces } from "../shared/saved-places";
import { RequestError } from "../shared/request-error";
import { useCustomerData } from "@/hooks/use-customer-data";
import { useCustomerRewards } from "@/hooks/use-customer-rewards";
import { bookingVoucherChoices } from "@/lib/customer-booking-vouchers";
import { isRewardSku, REWARD_STORE, rewardQuote, type RewardVoucherView } from "@/lib/reward-policy";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { readCustomerBooking } from "@/lib/offline-bookings";
import { readSnapshot, saveSnapshot } from "@/lib/offline-data";
import { customerResponse, CustomerRequestError } from "@/lib/customer-request";
import { closeCheckout, checkoutIdFromUrl } from "@/lib/customer-checkout-client";
import { cashDueForBooking, isDemoPayment } from "@/lib/payment-policy";
import { DiscardDraftDialog } from "./discard-draft-dialog";
import type { FareBreakdown } from "@/lib/fare";
import { useServiceArea } from "@/hooks/use-service-area";
import { FetchItLoader } from "@/components/fetchit/shared/loading";
import { pickupScheduleIso, pickupScheduleInput, formatPickupSchedule } from "@/lib/pickup-schedule";
import { RIDE_ROUTE_COLOR, type RoadPoint } from "@/lib/road-route";

// Customer dashboard — bookings list, booking form, live tracking modal.
// All client-side; view state lives in this component.

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  Package,
  MapPin,
  Truck,
  Clock,
  Car,
  Navigation,
  Phone,
  CheckCircle2,
  AlertCircle,
  ArrowLeft,
  ChevronDown,
  Flag,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { useAppStore, type AuthUser } from "@/lib/store";
import {
  VEHICLE_LIST,
  PASSENGER_CAPACITY,
  isBookingVehicle,
  type BookingType,
  VEHICLES,
  type VehicleClass,
  type BookingStatus,
} from "@/lib/constants";
import { cn } from "@/lib/utils";
import { PlaceAutocompleteInput, type PlaceValue } from "../shared/place-autocomplete-input";
import { LocationMap, type LocationPickerPanel } from "../shared/location-map";
import bookingStyles from "./mobile-booking.module.css";
import { StatusBadge } from "../shared/status-badge";
import { LiveTrackingMap } from "../shared/live-tracking-map";
import { RideTrackingView } from "./ride-tracking-view";
import { DeliveryPhotoPreview } from "./delivery-photo-preview";

export interface Booking {
  id: string;
  refCode: string;
  type: "RIDE" | "DELIVERY";
  customerId: string;
  riderId: string | null;
  pickupLabel: string;
  pickupLat: number;
  pickupLng: number;
  dropoffLabel: string;
  dropoffLat: number;
  dropoffLng: number;
  vehicleClass: VehicleClass;
  cargoWeightKg: number;
  passengers: number;
  cargoNotes: string | null;
  scheduledAt: string | null;
  distanceKm: number;
  baseFare: number;
  surgeMultiplier: number;
  totalFare: number;
  rewardDiscount?: number;
  rewardStamps?: number | null;
  paymentMethod?: string;
  paymentStatus?: PaymentStatus;
  cancellationReason?: string | null;
  riderReleasedAt?: string | null;
  matchedBeforeAcceptance?: boolean;
  currency: string;
  status: BookingStatus;
  etaMinutes: number | null;
  createdAt: string;
  updatedAt: string;
  cancelledAt?: string | null;
  deliveredAt?: string | null;
  customerPickupConfirmedAt?: string | null;
  customerDropoffConfirmedAt?: string | null;
  pickupStage?: PickupStage | null;
  customer: { id: string; name: string; phone: string | null };
  rider: {
    id: string;
    name: string;
    phone: string | null;
    vehicleClass: string | null;
    vehiclePlate: string | null;
    rating: number;
    ratingCount?: number;
    totalDeliveries?: number;
  } | null;
  trackingUpdates?: { lat: number; lng: number; createdAt: string }[];
  deliveryProofs: {
    id: string;
    proofType: "SIGNATURE" | "OTP" | "PHOTO";
    signatureSvg: string | null;
    verifiedAt: string | null;
    photoUrl: string | null;
    recipientName: string | null;
    createdAt: string;
  }[];
}

type BookingList = { bookings: Booking[]; nextCursor: string | null };
type BookingsTab = "active" | "history";

function readBookingList(userId: string, query: string) {
  const saved = readSnapshot<BookingList>(userId, "/api/bookings?" + query);
  return saved && Array.isArray(saved.data.bookings) ? saved : null;
}

export function CustomerDashboard({ bookingType = "DELIVERY" }: { bookingType?: BookingType }) {
  const online = useOnlineStatus();
  const offlineAccess = useAppStore(state => state.offlineAccess);
  const isRide = bookingType === "RIDE";
  const ServiceIcon = isRide ? Car : Package;
  const user = useAppStore((s) => s.user) as AuthUser | null;
  const { toast } = useToast();
  const { ratingBooking, observeRatings, dismissRating } = useCompletedBookingRatings();
  const [ratingCheck, setRatingCheck] = useState(0);
  const markRated = useCallback((id: string) => {
    if (ratingBooking?.id === id) dismissRating();
  }, [ratingBooking?.id, dismissRating]);

  const tab = useAppStore(s => s.bookingsTab);
  const setTab = useAppStore(s => s.setBookingsTab);
  const [initialSnapshot] = useState(() => readBookingList(user?.id ?? "", `filter=${tab}&type=${bookingType}`));
  const [bookings, setBookings] = useState<Booking[]>(() => initialSnapshot?.data.bookings ?? []);
  const [summaryBooking, setSummaryBooking] = useState<Booking | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [trackingBooking, setTrackingBooking] = useState<Booking | null>(null);
  const [openingBookingId, setOpeningBookingId] = useState<string | null>(null);
  const [proofError, setProofError] = useState<{ booking: Booking; message: string } | null>(null);
  const proofRequest = useRef<AbortController | null>(null);
  useEffect(() => () => proofRequest.current?.abort(), [tab, bookingType, user?.id]);
  async function openDeliveryProof(booking: Booking) {
    proofRequest.current?.abort();
    const controller = new AbortController();
    proofRequest.current = controller;
    setOpeningBookingId(booking.id); setProofError(null);
    try {
      const { data } = await readCustomerBooking<{ booking: Booking }>(user?.id ?? "", `/api/bookings/${encodeURIComponent(booking.id)}`, controller.signal);
      if (controller.signal.aborted) return;
      if (data.booking?.id !== booking.id) throw new Error("Couldn’t load delivery details. Try again.");
      setTrackingBooking(data.booking);
    } catch (error) {
      if (!controller.signal.aborted) setProofError({ booking, message: error instanceof Error ? error.message : "Couldn’t load delivery details. Try again." });
    } finally {
      if (proofRequest.current === controller) setOpeningBookingId(null);
    }
  }
  const pendingBookingId = useAppStore((state) => state.pendingBookingId);
  useEffect(() => {
    if (!pendingBookingId) return;
    const bookingId = pendingBookingId;
    let cancelled = false;
    async function open() {
      try {
        const { data } = await readCustomerBooking<{ booking: Booking }>(user?.id ?? "", `/api/bookings/${encodeURIComponent(bookingId)}`);
        if (!cancelled) { if (useAppStore.getState().pendingBookingPresentation === "tracking") setTrackingBooking(data.booking); else setSummaryBooking(data.booking); setSummaryError(null); }
      } catch { if (!cancelled) setSummaryError("Couldn’t open this booking. Try again from Notifications."); }
      finally { if (!cancelled) useAppStore.getState().clearPendingBooking(); }
    }
    void open();
    return () => { cancelled = true; };
  }, [pendingBookingId, user?.id]);
  const [filters, setFilters] = useState(emptyHistoryFilter);
  const [nextCursor, setNextCursor] = useState<string | null>(() => initialSnapshot?.data.nextCursor ?? null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(() => initialSnapshot?.savedAt ?? null);
  const [loading, setLoading] = useState(!initialSnapshot);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadSequence = useRef(0);
  const [showNew, setShowNew] = useState(false);
  const [repeatBooking, setRepeatBooking] = useState<Booking | null>(null);
  const [rideConflict, setRideConflict] = useState<RideBookingConflict | null>(null);
  const [checkingRide, setCheckingRide] = useState(false);
  const rideCheck = useRef<AbortController | null>(null);
  useEffect(() => () => {
    rideCheck.current?.abort();
    rideCheck.current = null;
  }, [user?.id]);

  const requestNewBooking = useCallback(async (repeat: Booking | null = null) => {
    if (rideCheck.current) return;
    if (isRide && online && !offlineAccess) {
      const controller = new AbortController();
      rideCheck.current = controller;
      setCheckingRide(true);
      try {
        const response = await fetch("/api/bookings/ride-availability", {
          cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        if (controller.signal.aborted) return;
        if (response.ok) {
          const { conflict } = await response.json() as { conflict: RideBookingConflict | null };
          if (controller.signal.aborted) return;
          if (conflict) {
            setShowNew(false);
            setRideConflict(conflict);
            return;
          }
        }
      } catch {
        if (controller.signal.aborted) return;
        // Let the customer prepare a draft. The booking API checks again at confirmation.
      } finally {
        if (rideCheck.current === controller) {
          rideCheck.current = null;
          setCheckingRide(false);
        }
      }
    }
    setRepeatBooking(repeat);
    setShowNew(true);
  }, [isRide, online, offlineAccess]);
  useEffect(() => {
    if (!showNew || !online || offlineAccess) return;
    // Load the map while the booking rating check is still running.
    void loadLeaflet().catch(() => {});
  }, [showNew, online, offlineAccess]);
  const newBookingRequested = useAppStore(s => s.newBookingRequested);
  useEffect(() => {
    if (!newBookingRequested) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      useAppStore.getState().clearNewBookingRequest();
      void requestNewBooking();
    });
    return () => { cancelled = true; };
  }, [newBookingRequested, requestNewBooking]);
  const loadedQuery = useRef<string | null>(null);
  const [refreshing, setRefreshing] = useState(!!initialSnapshot && online && !offlineAccess);
  useCustomerOverlayHistory(showNew || !!rideConflict || !!pendingBookingId || !!trackingBooking || !!summaryBooking || !!summaryError, () => {
    if (pendingBookingId) useAppStore.getState().clearPendingBooking();
    setShowNew(false); setRideConflict(null); setTrackingBooking(null); setSummaryBooking(null); setSummaryError(null);
  });
  const handleTrackingUpdate = useCallback((updated: Partial<Booking>) => {
    if (!trackingBooking) return;
    const next = mergeBookingUpdate(trackingBooking, updated);
    observeRatings([trackingBooking, next]);
    setTrackingBooking(previous => previous?.id === trackingBooking.id ? mergeBookingUpdate(previous, updated) : previous);
  }, [trackingBooking, observeRatings]);

  function applyBookingUpdate(id: string, update: Partial<Booking>) {
    setBookings(previous => previous.map(booking => booking.id === id ? mergeBookingUpdate(booking, update) : booking).filter(booking => tab !== "active" || !["DELIVERED", "CANCELLED"].includes(booking.status)));
    setTrackingBooking(previous => previous?.id === id ? mergeBookingUpdate(previous, update) : previous);
    setSummaryBooking(previous => previous?.id === id ? mergeBookingUpdate(previous, update) : previous);
    setSavedAt(null);
  }

  function queryString(cursor?: string, status: BookingsTab = tab) {
    const query = new URLSearchParams({ filter: status, type: bookingType });
    if (status === "history") {
      if (filters.query.trim()) query.set("q", filters.query.trim());
      if (filters.status) query.set("status", filters.status);
      if (filters.date) query.set("date", filters.date);
    }
    if (cursor) query.set("cursor", cursor);
    return query.toString();
  }

  function showBookingList(saved: ReturnType<typeof readBookingList>) {
    setBookings(saved?.data.bookings ?? []);
    setNextCursor(saved?.data.nextCursor ?? null);
    setSavedAt(saved?.savedAt ?? null);
  }

  function switchBookingsTab(next: BookingsTab) {
    if (next === tab) return;
    // Switch the controls and the destination's rows in the same render.
    const saved = readBookingList(user?.id ?? "", queryString(undefined, next));
    loadSequence.current++;
    if (!saved) loadedQuery.current = null;
    proofRequest.current?.abort();
    setOpeningBookingId(null);
    setProofError(null);
    showBookingList(saved);
    setLoading(!saved);
    setRefreshing(!!saved && online && !offlineAccess);
    setLoadingMore(false);
    setLoadError(null);
    setMoreError(null);
    setTab(next);
  }

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true); setMoreError(null);
    const sequence = loadSequence.current;
    try {
      const result = await readCustomerBooking<BookingList>(user?.id ?? "", "/api/bookings?" + queryString(nextCursor));
      const data = result.data;
      if (sequence !== loadSequence.current) return;
      if (result.cached) setSavedAt(previous => Math.min(previous ?? result.savedAt, result.savedAt));
      setBookings((previous) => [...previous, ...data.bookings.filter((booking) => !previous.some((item) => item.id === booking.id))]);
      setNextCursor(data.nextCursor);
    } catch { if (sequence === loadSequence.current) setMoreError("Couldn’t load older bookings. Try again."); }
    finally { if (sequence === loadSequence.current) setLoadingMore(false); }
  }
  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    const query = queryString();
    const path = "/api/bookings?" + query;
    const initial = loadedQuery.current !== query;
    const saved = initial ? readBookingList(user?.id ?? "", query) : null;
    if (initial) showBookingList(saved);
    setLoading(initial && !saved);
    setRefreshing(!initial || !!saved);
    setLoadingMore(false);
    setLoadError(null);
    try {
      const result = await readCustomerBooking<BookingList>(user?.id ?? "", path);
      const data = result.data;
      if (sequence === loadSequence.current) setSavedAt(result.cached ? result.savedAt : null);
      if (!Array.isArray(data.bookings)) throw new Error("Couldn’t load bookings. Try again.");
      if (sequence === loadSequence.current) { loadedQuery.current = query; if (!result.cached) observeRatings(data.bookings); setBookings(data.bookings ?? []); setNextCursor(data.nextCursor ?? null); setMoreError(null); }
    } catch (e) {
      if (sequence === loadSequence.current) {
        setSavedAt(null);
        setBookings([]);
        setNextCursor(null);
        setLoadError(e instanceof Error && e.name !== "TimeoutError" && e.message !== "Failed to fetch" ? e.message : "Connection interrupted. Check your connection and try again.");
      }
    } finally {
      if (sequence === loadSequence.current) { setLoading(false); setRefreshing(false); }
    }
  }, [tab, filters, bookingType, user?.id, observeRatings]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled) void load(); });
    window.addEventListener("online", load);
    return () => { cancelled = true; window.removeEventListener("online", load); };
  }, [load]);

  function onNewBookingCreated(b: Booking, recovered = false) {
    observeRatings([b]);
    const key = `/api/bookings?filter=active&type=${bookingType}`;
    const saved = readSnapshot<{ bookings: Booking[] }>(user?.id ?? "", key);
    saveSnapshot(user?.id ?? "", `/api/bookings/${b.id}`, { booking: b });
    const active = isActiveBooking(b.status);
    saveSnapshot(user?.id ?? "", key, { bookings: [...(active ? [b] : []), ...(saved?.data.bookings ?? bookings).filter(item => item.id !== b.id && isActiveBooking(item.status))], nextCursor: null });
    if (active) setBookings((prev) => [b, ...prev.filter((x) => x.id !== b.id)]);
    setShowNew(false);
    setTab(active ? "active" : "history");
    setSummaryBooking(b);
    window.dispatchEvent(new Event(CUSTOMER_BOOKING_REFRESH));
    toast({
      title: recovered ? "Booking found" : "Booking requested",
      description: recovered ? `${b.refCode} · ${customerStatusLabel(b.status, b.type)}` : b.scheduledAt && new Date(b.scheduledAt) > new Date() ? `${b.refCode} · Scheduled for ${formatPickupSchedule(b.scheduledAt)} (PH time). Matching starts at pickup time.` : `${b.refCode} · ${formatPeso(cashDueForBooking(b.totalFare, b.rewardDiscount))} · ${
        b.rider ? (isRide ? "Driver matched!" : "Rider matched!") : (isRide ? "Searching for a driver…" : "Searching for a rider…")
      }`,
    });
  }

  const { lastChecked, offline } = useBookingUpdates<Booking>(user?.id ?? "", bookingType, (updated) => {
    observeRatings(updated);
    if (tab === "active" && !loading) { setBookings(previous => updated.map(latest => { const current = previous.find(booking => booking.id === latest.id); return current ? mergeBookingUpdate(current, latest) : latest; }).filter(booking => !["DELIVERED", "CANCELLED"].includes(booking.status))); setSavedAt(null); }
    setSummaryBooking(previous => {
      const latest = updated.find(booking => booking.id === previous?.id);
      return previous && latest ? mergeBookingUpdate(previous, latest) : previous;
    });
    setTrackingBooking((previous) => {
      const latest = updated.find((booking) => booking.id === previous?.id);
      // The dialog owns fresh GPS/proof data; list status patches must preserve it.
      return previous && latest ? mergeBookingUpdate(previous, { status: latest.status, etaMinutes: latest.etaMinutes, riderId: latest.riderId, rider: latest.rider, customerPickupConfirmedAt: latest.customerPickupConfirmedAt, customerDropoffConfirmedAt: latest.customerDropoffConfirmedAt, pickupStage: latest.pickupStage, matchedBeforeAcceptance: latest.matchedBeforeAcceptance, riderReleasedAt: latest.riderReleasedAt, cancellationReason: latest.cancellationReason, paymentStatus: latest.paymentStatus, paymentMethod: latest.paymentMethod, updatedAt: latest.updatedAt }) : previous;
    });
  });
  // Follow the open booking immediately, even when the list is on its idle timer.
  const waitingSummaryId = online && !offlineAccess && summaryBooking && isAwaitingAcceptance(summaryBooking.status) ? summaryBooking.id : "";
  useTrackingUpdates<Booking>(waitingSummaryId, update => applyBookingUpdate(waitingSummaryId, update), { intervalMs: 1500, includeLocation: false });
  const showSavedNotice = savedAt !== null && (!refreshing || !online || offlineAccess);
  return (
    <CustomerAppShell selected="bookings" title="Bookings">
    <div data-booking-service={isRide ? "ride" : "delivery"} className="min-w-0 space-y-5">
      <BookingToolbar
        isRide={isRide} tab={tab} onTab={switchBookingsTab}
        onService={service => useAppStore.getState().chooseMode(service)}
        onBook={service => {
          if (service === (isRide ? "ride" : "delivery")) void requestNewBooking();
          else useAppStore.getState().startBooking(service);
        }}
        status={!online || offlineAccess || offline || showSavedNotice ? (!online ? "Offline · Saved bookings" : "Reconnecting…") : lastChecked ? "Updated " + lastChecked.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "Checking booking updates…"}
        paused={!online || offlineAccess || offline || showSavedNotice}
        refreshing={refreshing} refreshDisabled={loading || refreshing || !online}
        onRefresh={() => void load()}
      />
      <div key={tab} aria-busy={loading} className={cn("min-w-0 space-y-5", bookingStyles.results)}>
        {showSavedNotice && <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">Saved · updated {new Date(savedAt).toLocaleString()} · May be out of date.</p>}
        {tab === "history" && <HistoryFilters bookingType={bookingType} value={filters} onChange={setFilters} />}
        {tab === "history" && openingBookingId && <p role="status" className="text-sm text-muted-foreground">Loading delivery proof…</p>}
        {tab === "history" && proofError && <RequestError message={proofError.message} onRetry={() => void openDeliveryProof(proofError.booking)} />}
        {loadError && bookings.length > 0 && !loading && <RequestError message={loadError} onRetry={() => void load()} />}
        {loading ? (
          <div role="status" className="flex flex-col items-center gap-3 py-16 text-sm text-muted-foreground">
            <FetchItLoader className="h-14 w-14" />
            <p>Loading {isRide ? "rides" : "deliveries"}…</p>
          </div>
        ) : loadError && bookings.length === 0 ? (
          <RequestError message={loadError} onRetry={() => void load()} />
        ) : bookings.length === 0 ? (
          <BookingEmptyState history={tab === "history"} filtered={tab === "history" && Object.values(filters).some(value => value.trim())} service={isRide ? "rides" : "deliveries"} offline={!online || offlineAccess || showSavedNotice} onClear={() => setFilters(emptyHistoryFilter)} />
        ) : (
          <div className={tab === "history" ? "min-w-0 space-y-2" : "grid min-w-0 grid-cols-[minmax(0,1fr)] sm:grid-cols-2 gap-4"}>
            {bookings.map((b) => (
              tab === "history" ? <BookingHistoryRow key={b.id} booking={b} opening={openingBookingId === b.id} onOpen={() => b.type === "DELIVERY" && b.status === "DELIVERED" ? void openDeliveryProof(b) : setSummaryBooking(b)} /> : (
              <CustomerBookingCard
                key={b.id}
                booking={b}
                readOnly={!online || offlineAccess || !!savedAt}
                onTrack={() => { if (isAwaitingAcceptance(b.status)) setSummaryBooking(b); else setTrackingBooking(b); }}
                onUpdated={update => applyBookingUpdate(b.id, update)}
                updatesPaused={offline || !!loadError}
                onRefresh={load}
                onRepeat={() => void requestNewBooking(b)}
              />
              )
            ))}
          </div>
        )}
        {tab === "history" && nextCursor && !loading && <Button variant="outline" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? "Loading…" : "Load older bookings"}</Button>}
        {moreError && <RequestError message={moreError} onRetry={() => void loadMore()} />}
      </div>

      {checkingRide && <SlowRequestFeedback message="Still checking your rides…" />}

      <Dialog open={!!rideConflict} onOpenChange={open => { if (!open) setRideConflict(null); }}>
        <DialogContent className="sm:max-w-sm">
          {rideConflict && ("activeRideId" in rideConflict ? <>
            <DialogHeader>
              <DialogTitle>Finish your current ride first</DialogTitle>
              <DialogDescription>You can book another ride once this one ends.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" onClick={() => {
                setRideConflict(null);
                useAppStore.getState().openBookingSummary(rideConflict.activeRideId, "ride");
              }}>View current ride</Button>
            </DialogFooter>
          </> : <>
            <DialogHeader>
              <DialogTitle>You have a ride checkout open</DialogTitle>
              <DialogDescription>Finish or close that checkout before booking another ride.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button asChild><a href={`/checkout/${encodeURIComponent(rideConflict.checkoutId)}`}>View checkout</a></Button>
            </DialogFooter>
          </>)}
        </DialogContent>
      </Dialog>

      {/* New booking modal */}
      <Dialog open={showNew} onOpenChange={setShowNew}>
        <DialogContent
          data-booking-dialog=""
          className={cn("mobile-fullscreen-dialog top-0 left-0 translate-x-0 translate-y-0 sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 flex flex-col overflow-hidden p-0 sm:max-w-2xl sm:p-0", bookingStyles.dialog)}
        >
          <DialogHeader className={cn("shrink-0 px-4 pt-4 sm:px-6", bookingStyles.header)}>
            <DialogTitle className="flex items-center gap-2">
              <ServiceIcon className={cn("h-5 w-5 text-primary", bookingStyles.titleIcon)} /> Book a {isRide ? "ride" : "delivery"}
            </DialogTitle>
            <DialogDescription className="sr-only">Choose your route and review the fare.</DialogDescription>
          </DialogHeader>
          <BookingRatingGate connected={online && !offlineAccess} revision={ratingCheck} onRated={markRated}>
            <BookingForm
              bookingType={bookingType}
              initialBooking={repeatBooking}
              onCreate={onNewBookingCreated}
              onCancel={() => setShowNew(false)}
              onRatingRequired={() => setRatingCheck(value => value + 1)}
              onRideConflict={() => void requestNewBooking(repeatBooking)}
            />
          </BookingRatingGate>
        </DialogContent>
      </Dialog>

      {/* Tracking modal */}
      <Dialog open={!!trackingBooking} onOpenChange={(o) => !o && setTrackingBooking(null)}>
        <DialogContent data-booking-feedback-theme={trackingBooking?.type} onOpenAutoFocus={event => {
          if (trackingBooking?.type !== "RIDE" || !(event.target instanceof HTMLElement)) return;
          const title = event.target.querySelector<HTMLElement>("[data-ride-tracking-title]");
          if (!title) return;
          event.preventDefault();
          title.focus({ preventScroll: true });
        }} className={cn(
          "mobile-fullscreen-dialog top-0 left-0 h-dvh w-screen max-w-none max-h-dvh translate-x-0 translate-y-0 rounded-none sm:top-1/2 sm:left-1/2 sm:h-auto sm:w-full sm:max-w-2xl sm:max-h-[92vh] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-lg",
          (trackingBooking?.type === "RIDE" || trackingBooking?.status === "DELIVERED") ? "flex flex-col gap-0 overflow-hidden p-0" : "overflow-y-auto p-4 sm:p-6",
          trackingBooking?.type === "DELIVERY" && trackingBooking.status === "DELIVERED" && "sm:p-0",
        )}>
          {trackingBooking && (trackingBooking.type === "RIDE" ? (
            <RideTrackingView key={trackingBooking.id} ride={trackingBooking} updatesPaused={offline} readOnly={!online || offlineAccess || !!savedAt} onClose={() => setTrackingBooking(null)} onCancelled={load} onUpdated={handleTrackingUpdate} />
          ) : (
            <>
              {trackingBooking.status === "DELIVERED" ? (
                <DialogHeader className="shrink-0 gap-1 px-4 pt-3 pb-4 pr-16 text-left sm:px-6 sm:pt-5 sm:pr-16">
                  <DialogTitle className="flex items-center gap-2 text-xl leading-tight">
                    <CheckCircle2 className="size-5 shrink-0 text-primary" aria-hidden="true" /> Delivery completed
                  </DialogTitle>
                  <DialogDescription>{trackingBooking.refCode}</DialogDescription>
                </DialogHeader>
              ) : (
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2">
                    <Navigation className="h-5 w-5 text-primary" /> {trackingBooking.status === "CANCELLED" ? "Delivery cancelled" : "Track delivery"} · {trackingBooking.refCode}
                  </DialogTitle>
                  <DialogDescription className="sr-only">{trackingBooking.refCode}</DialogDescription>
                </DialogHeader>
              )}
              <TrackingView
                key={trackingBooking.id}
                booking={trackingBooking}
                updatesPaused={offline || offlineAccess || !!savedAt}
                onClose={() => setTrackingBooking(null)}
                onUpdated={handleTrackingUpdate}
                onCancelled={load}
              />
            </>
          ))}
        </DialogContent>
      </Dialog>

      <Dialog open={!!summaryBooking} onOpenChange={(open) => !open && setSummaryBooking(null)}><DialogContent data-booking-feedback-theme={summaryBooking?.type} className="gap-0 rounded-2xl p-4 sm:max-w-lg sm:p-6"><DialogHeader className="mb-4 border-b pb-3 pr-12 text-left"><DialogTitle>{summaryBooking?.type === "RIDE" ? "Ride details" : "Delivery details"}</DialogTitle><DialogDescription>{summaryBooking?.refCode}</DialogDescription></DialogHeader>{summaryBooking && <BookingSummary booking={summaryBooking} updatesPaused={!online || offline || offlineAccess || !!savedAt} onUpdated={update => applyBookingUpdate(summaryBooking.id, update)} onCancelled={() => { void load(); }} onRepeat={() => {
        setSummaryBooking(null);
        void requestNewBooking(summaryBooking);
      }} onDetails={() => { setTrackingBooking(summaryBooking); setSummaryBooking(null); }} />}</DialogContent></Dialog>
      <Dialog open={!!summaryError} onOpenChange={(open) => !open && setSummaryError(null)}><DialogContent><DialogHeader><DialogTitle>Booking unavailable</DialogTitle><DialogDescription>{summaryError}</DialogDescription></DialogHeader></DialogContent></Dialog>
      {ratingBooking && !trackingBooking && !summaryBooking && !showNew && !summaryError && <BookingActions key={"rating:" + ratingBooking.id} booking={ratingBooking} completionReminder onDismissReminder={dismissRating} readOnly={!online || offlineAccess || !!savedAt} />}
    </div>
    </CustomerAppShell>
  );
}

type BookingFareEstimate = {
  distanceKm: number;
  fare: FareBreakdown;
  etaMinutes: number;
  routeQuote?: string;
  routeCoordinates?: [longitude: number, latitude: number][];
  routingSource?: "openrouteservice" | "estimate";
  vehicle?: { includedKm: number; perKm?: number; longHaulPerKm?: number };
};

type BookingSubmissionResult = { booking?: Booking; checkoutUrl?: string; pending?: boolean; expired?: boolean };
type AttemptCheck = { key: string; status: "checking" | "missing" | "unavailable" };

// ------------------------------ Booking form ------------------------------
const MOBILE_BOOKING_QUERY = "(width < 40rem)";
const MOBILE_BOOKING_SHEET_REVEAL = "motion-safe:max-sm:animate-in motion-safe:max-sm:slide-in-from-bottom-2 motion-safe:max-sm:duration-200 motion-safe:max-sm:ease-out";

function subscribeToMobileBooking(onChange: () => void) {
  const media = window.matchMedia(MOBILE_BOOKING_QUERY);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function BookingForm({
  bookingType,
  onCreate,
  onCancel,
  onRatingRequired,
  onRideConflict,
  initialBooking,
}: {
  bookingType: BookingType;
  initialBooking: Booking | null;
  onCreate: (b: Booking, recovered?: boolean) => void;
  onCancel: () => void;
  onRatingRequired: () => void;
  onRideConflict: () => void;
}) {
  const { toast } = useToast();
  const userId = useAppStore((state) => state.user?.id ?? "anonymous");
  const online = useOnlineStatus();
  const offlineAccess = useAppStore(state => state.offlineAccess);
  const isRide = bookingType === "RIDE";
  const connected = online && !offlineAccess;
  const mobileBooking = useSyncExternalStore(subscribeToMobileBooking, () => window.matchMedia(MOBILE_BOOKING_QUERY).matches, () => false);
  const ServiceIcon = isRide ? Car : Package;
  const emptyDraft = { pickupLabel: "", pickupLat: "", pickupLng: "", dropoffLabel: "", dropoffLat: "", dropoffLng: "", vehicleClass: "MOTORCYCLE" as VehicleClass, cargoWeightKg: "2", passengers: "1", cargoNotes: "", scheduledAt: "" };
  const [draft, setDraft] = useCustomerData(userId, isRide ? "ride-booking-draft" : "delivery-draft", emptyDraft, true);
  const [resumingDraft] = useState(() => !initialBooking && Boolean(draft.pickupLabel || draft.dropoffLabel));
  const [pendingSubmission, setPendingSubmission] = useCustomerData<{ key: string; body: string } | null>(userId, isRide ? "ride-booking-submission" : "delivery-booking-submission", null, true);
  const submissionRunning = useRef(false);
  const attemptRequest = useRef<AbortController | null>(null);
  const [attemptCheck, setAttemptCheck] = useState<AttemptCheck | null>(null);
  const attemptStatus = attemptCheck?.key === pendingSubmission?.key ? attemptCheck?.status : undefined;
  const needsStatusCheck = !!pendingSubmission && attemptStatus !== "missing";
  const [discardOpen, setDiscardOpen] = useState(false);
  const [discardError, setDiscardError] = useState<string | null>(null);
  const paymentSelect = useRef<HTMLSelectElement>(null);
  const pendingPaymentMethod = useMemo(() => {
    try {
      const method = JSON.parse(pendingSubmission?.body ?? "null")?.paymentMethod;
      return typeof method === "string" ? method : undefined;
    } catch { return undefined; }
  }, [pendingSubmission]);
  const pendingOnline = !!pendingPaymentMethod && isDemoPayment(pendingPaymentMethod);
  const { pickupLabel, pickupLat, pickupLng, dropoffLabel, dropoffLat, dropoffLng, cargoWeightKg, cargoNotes, scheduledAt } = draft;
  // Old drafts and repeat bookings may contain vehicle classes no longer offered.
  const vehicleClass = isBookingVehicle(draft.vehicleClass) ? draft.vehicleClass : "MOTORCYCLE";
  const passengers = draft.passengers ?? "1";
  const passengerCapacity = PASSENGER_CAPACITY[vehicleClass] ?? 1;
  const setPickupLabel = (value: typeof draft.pickupLabel) => setDraft((previous) => ({ ...previous, pickupLabel: value }));
  const setPickupLat = (value: typeof draft.pickupLat) => setDraft((previous) => ({ ...previous, pickupLat: value }));
  const setPickupLng = (value: typeof draft.pickupLng) => setDraft((previous) => ({ ...previous, pickupLng: value }));
  const setDropoffLabel = (value: typeof draft.dropoffLabel) => setDraft((previous) => ({ ...previous, dropoffLabel: value }));
  const setDropoffLat = (value: typeof draft.dropoffLat) => setDraft((previous) => ({ ...previous, dropoffLat: value }));
  const setDropoffLng = (value: typeof draft.dropoffLng) => setDraft((previous) => ({ ...previous, dropoffLng: value }));
  const setVehicleClass = (value: typeof draft.vehicleClass) => setDraft((previous) => ({ ...previous, vehicleClass: value }));
  const setPassengers = (value: string) => setDraft((previous) => ({ ...previous, passengers: value }));
  const setCargoWeightKg = (value: typeof draft.cargoWeightKg) => setDraft((previous) => ({ ...previous, cargoWeightKg: value }));
  const setCargoNotes = (value: typeof draft.cargoNotes) => setDraft((previous) => ({ ...previous, cargoNotes: value }));
  const setScheduledAt = (value: typeof draft.scheduledAt) => setDraft((previous) => ({ ...previous, scheduledAt: value }));
  useEffect(() => {
    if (!initialBooking) return;
    setDraft({ pickupLabel: initialBooking.pickupLabel, pickupLat: String(initialBooking.pickupLat), pickupLng: String(initialBooking.pickupLng), dropoffLabel: initialBooking.dropoffLabel, dropoffLat: String(initialBooking.dropoffLat), dropoffLng: String(initialBooking.dropoffLng), vehicleClass: initialBooking.vehicleClass, cargoWeightKg: String(initialBooking.cargoWeightKg), passengers: String(initialBooking.passengers ?? 1), cargoNotes: initialBooking.cargoNotes ?? "", scheduledAt: "" });
    // Apply a repeat once on opening; subsequent edits belong to the draft.
  }, [initialBooking]);

  // Fare estimate
  const [fareEstimate, setEstimate] = useState<BookingFareEstimate | null>(null);
  const [estimating, setEstimating] = useState(false);
  const fareSequence = useRef(0);
  const fareRequest = useRef<AbortController | null>(null);
  const fareRetryAt = useRef(0);
  const [fareRetrySeconds, setFareRetrySeconds] = useState(0);
  const fareRetryWaiting = fareRetrySeconds > 0;
  const fareKey = JSON.stringify([online, offlineAccess, pickupLat, pickupLng, dropoffLat, dropoffLng, bookingType, vehicleClass, isRide ? passengers : cargoWeightKg, scheduledAt]);
  const geometryKey = JSON.stringify([pickupLat, pickupLng, dropoffLat, dropoffLng, vehicleClass]);
  const [roadRoute, setRoadRoute] = useState<{ key: string; path: RoadPoint[] } | null>(null);
  const [estimatedKey, setEstimatedKey] = useState<string | null>(null);
  const estimate = estimatedKey === fareKey ? fareEstimate : null;
  const [estimateError, setEstimateError] = useState<string | null>(null);

  const [paymentMethod, setPaymentMethod] = useCustomerData(userId, isRide ? "ride-payment-method" : "delivery-payment-method", "CASH", true);
  const [selectedReward, setRewardSelection] = useCustomerData<RewardVoucherView | null>(userId, isRide ? "ride-booking-voucher" : "delivery-booking-voucher", null, true);
  const [submitting, setSubmitting] = useState(false);
  const [locationFeedback, setLocationFeedback] = useState<{target: "pickup" | "dropoff"; message: string} | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { area, failed: coverageFailed } = useServiceArea();
  const pickupIssue = useMemo(() => pickupLat && pickupLng ? area?.serviceAreaIssue({ lat: Number(pickupLat), lng: Number(pickupLng) }) : null, [area, pickupLat, pickupLng]);
  const dropoffIssue = useMemo(() => dropoffLat && dropoffLng ? area?.serviceAreaIssue({ lat: Number(dropoffLat), lng: Number(dropoffLng) }) : null, [area, dropoffLat, dropoffLng]);
  const coverageError = area ? area.serviceAreaMessage(pickupIssue ?? null, "pickup") ?? area.serviceAreaMessage(dropoffIssue ?? null, "drop-off") : null;

  // Keep data entry separate from the final review and payment decision.
  const [step, setStep] = useState<0 | 1 | 2 | 3>(() => {
    if (initialBooking) return 0;
    const returningToPayment = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("review") === "payment";
    return pendingSubmission || (returningToPayment && draft.pickupLabel && draft.dropoffLabel) ? 3 : 0;
  });
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("review") !== "payment") return;
    url.searchParams.delete("review");
    window.history.replaceState(window.history.state, "", url);
    paymentSelect.current?.focus();
  }, []);
  const { rewards, rewardStatus, refreshRewards } = useCustomerRewards(userId, step === 3 && connected);
  const voucherChoices = step === 3 && rewards?.enabled
    ? bookingVoucherChoices(rewards.vouchers, selectedReward, bookingType, vehicleClass, estimate?.fare.totalFare) : [];
  const selectedChoice = selectedReward && voucherChoices.find(({ voucher }) => voucher.id === selectedReward.id && voucher.sku === selectedReward.sku);
  const appliedReward = selectedChoice?.quote ?? (rewards?.enabled && estimate && selectedReward && pendingSubmission && isRewardSku(selectedReward.sku)
    ? rewardQuote(selectedReward.sku, bookingType, vehicleClass, estimate.fare.totalFare) : null);
  const [reviewDraft, setReviewDraft] = useState<typeof draft | null>(null);
  const [pinPicker, setPinPicker] = useState<"pickup" | "dropoff" | null>(null);
  const [pickerZoom, setPickerZoom] = useState<number>();
  const mapTarget = connected && !mobileBooking ? pinPicker : null;
  const stepContent = useRef<HTMLDivElement>(null);
  function goToStep(next: 0 | 1 | 2 | 3) {
    setError(null);
    setPinPicker(null);
    setStep(next);
  }
  function editFromReview(next: 0 | 1 | 2) {
    setReviewDraft({ ...draft });
    goToStep(next);
  }
  function returnToReview(saveChanges: boolean) {
    if (!saveChanges && reviewDraft) setDraft(reviewDraft);
    setReviewDraft(null);
    goToStep(3);
  }
  function goBack() {
    if (reviewDraft) returnToReview(false);
    else if (step === 0) onCancel();
    else goToStep((step - 1) as 0 | 1 | 2);
  }
  useEffect(() => {
    stepContent.current?.scrollTo({ top: 0 });
    stepContent.current?.focus({ preventScroll: true });
  }, [step, mapTarget]);
  useEffect(() => () => attemptRequest.current?.abort(), []);
  useEffect(() => {
    const viewport = window.visualViewport;
    const dialog = stepContent.current?.closest<HTMLElement>("[data-booking-dialog]");
    if (!viewport || !dialog) return;
    const update = () => {
      // Safari can shrink only the visual viewport when the keyboard opens.
      // Leave layout zoom to the browser for users who pinch to magnify.
      const keyboardOpen = viewport.scale === 1 && window.innerHeight - viewport.height > 80;
      if (keyboardOpen) {
        dialog.style.setProperty("--booking-viewport-height", `${viewport.height}px`);
        dialog.style.setProperty("--booking-viewport-top", `${viewport.offsetTop}px`);
      } else {
        dialog.style.removeProperty("--booking-viewport-height");
        dialog.style.removeProperty("--booking-viewport-top");
      }
    };
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    update();
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      dialog.style.removeProperty("--booking-viewport-height");
      dialog.style.removeProperty("--booking-viewport-top");
    };
  }, []);

  function fillCurrentLocation(target: "pickup" | "dropoff") {
    setLocationFeedback({target, message: "Finding your location… Allow location access when asked."});
    const applyFallback = () => {
      toast({
        title: "We couldn’t get your location",
        description: "Search for an address or drop a pin.",
      });
    };

    if (!navigator.geolocation) {
      setLocationFeedback({target, message: "Location sharing is unavailable. Search for an address or use the map."});
      applyFallback();
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        setLocationFeedback(null);
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        // Fall back to raw coordinates immediately, then upgrade to a real
        // street address once (if) the Geocoder resolves.
        const rawLabel = `My location (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
        if (target === "pickup") {
          setPickupLabel(rawLabel);
          setPickupLat(String(lat));
          setPickupLng(String(lng));
        } else {
          setDropoffLabel(rawLabel);
          setDropoffLat(String(lat));
          setDropoffLng(String(lng));
        }
        const address = await reverseGeocode({ lat, lng }).catch(() => null);
        if (!address) return;
        setDraft(previous => {
          if (target === "pickup" && previous.pickupLat === String(lat) && previous.pickupLng === String(lng) && previous.pickupLabel === rawLabel) {
            return { ...previous, pickupLabel: address };
          }
          if (target === "dropoff" && previous.dropoffLat === String(lat) && previous.dropoffLng === String(lng) && previous.dropoffLabel === rawLabel) {
            return { ...previous, dropoffLabel: address };
          }
          return previous;
        });
      },
      (failure) => {
        setLocationFeedback({target, message: failure.code === 1 ? "Allow location access in your browser or search for an address." : "Couldn’t find your location. Check location settings or search for an address."});
        applyFallback();
      },
      { enableHighAccuracy: false, timeout: 4000 },
    );
  }

  let scheduleValid = true;
  if (scheduledAt) {
    try { scheduleValid = new Date(pickupScheduleIso(scheduledAt)!).getTime() > Date.now(); }
    catch { scheduleValid = false; }
  }
  const detailsValid = scheduleValid && (isRide
    ? Number.isInteger(Number(passengers)) && Number(passengers) >= 1 && Number(passengers) <= passengerCapacity
    : Number.isFinite(Number(cargoWeightKg)) && Number(cargoWeightKg) > 0 && Number(cargoWeightKg) <= VEHICLES[vehicleClass].capacityKg);
  function canEstimate() {
    return (
      pickupLabel &&
      pickupLat &&
      pickupLng &&
      dropoffLabel &&
      dropoffLat &&
      dropoffLng &&
      area &&
      !coverageError &&
      detailsValid
    );
  }

  async function fetchEstimate() {
    if (!online || offlineAccess || !canEstimate() || fareRequest.current || Date.now() < fareRetryAt.current) return;
    const sequence = ++fareSequence.current;
    const controller = new AbortController();
    fareRequest.current = controller;
    const timeout = setTimeout(() => controller.abort(), 45000);
    const timing = startBookingTiming("fare");
    setEstimating(true);
    setEstimate(null);
    setEstimateError(null);
    try {
      const res = await fetch("/api/fare/estimate", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json", ...timing.headers },
        body: JSON.stringify({
          type: bookingType,
          paymentMethod,
          passengers: isRide ? Number(passengers) : undefined,
          pickup: { lat: Number(pickupLat), lng: Number(pickupLng), label: pickupLabel },
          dropoff: { lat: Number(dropoffLat), lng: Number(dropoffLng), label: dropoffLabel },
          vehicleClass,
          cargoWeightKg: isRide ? undefined : Number(cargoWeightKg),
          scheduledAt: pickupScheduleIso(scheduledAt),
        }),
      });
      timing.response(res);
      const data = await customerResponse<BookingFareEstimate>(res, "Couldn’t load the fare. Try again.", true);
      if (sequence === fareSequence.current) {
        setEstimate(data);
        setEstimatedKey(fareKey);
        const path = (data.routeCoordinates ?? []).map(([lng, lat]) => ({ lat, lng }));
        setRoadRoute(previous => {
          // Price changes can reuse the line if the returned road is identical.
          if (previous?.key === geometryKey && previous.path.length === path.length &&
              previous.path.every((point, index) => point.lat === path[index].lat && point.lng === path[index].lng)) return previous;
          return { key: geometryKey, path };
        });
      }
      timing.finish(sequence === fareSequence.current ? "fare_ready" : "superseded");
    } catch (error) {
      timing.finish("failed");
      if (sequence === fareSequence.current) {
        setRoadRoute(previous => previous?.key === geometryKey ? previous : { key: geometryKey, path: [] });
        const seconds = error instanceof CustomerRequestError ? error.retryAfterSeconds : 0;
        fareRetryAt.current = Date.now() + seconds * 1000;
        setFareRetrySeconds(seconds);
        setEstimateError(controller.signal.aborted ? "Fare request timed out. Try again." : error instanceof Error ? error.message : "Couldn’t load the fare. Try again.");
      }
    } finally {
      clearTimeout(timeout);
      if (fareRequest.current === controller) fareRequest.current = null;
      if (sequence === fareSequence.current) setEstimating(false);
    }
  }

  // Auto-fetch estimate when all fields are present.
  useEffect(() => {
    fareRetryAt.current = 0;
    if (!online || offlineAccess || !canEstimate()) return;
    const t = setTimeout(() => { setFareRetrySeconds(0); void fetchEstimate(); }, 350);
    return () => { clearTimeout(t); fareSequence.current++; fareRequest.current?.abort(); fareRequest.current = null; };
  }, [area, online, offlineAccess, pickupLat, pickupLng, dropoffLat, dropoffLng, bookingType, vehicleClass, cargoWeightKg, passengers, scheduledAt]);

  useEffect(() => {
    if (!fareRetrySeconds) return;
    const timer = setInterval(() => setFareRetrySeconds(Math.max(0, Math.ceil((fareRetryAt.current - Date.now()) / 1000))), 1000);
    return () => clearInterval(timer);
  }, [fareRetryWaiting]);

  function completeSubmission(data: BookingSubmissionResult, recovered = false) {
    if (data.checkoutUrl && checkoutIdFromUrl(data.checkoutUrl)) {
      window.location.assign(data.checkoutUrl);
      return "checkout";
    }
    if (!data.booking?.id) return null;
    setDraft(emptyDraft);
    setPendingSubmission(null);
    setRewardSelection(null);
    onCreate(data.booking, recovered);
    return "confirmed";
  }

  function discardSavedDraft() {
    setPendingSubmission(null);
    setDraft(emptyDraft);
    setRewardSelection(null);
    setPaymentMethod("CASH");
    setDiscardOpen(false);
    onCancel();
  }

  async function handleCheckBooking(action: "resume" | "edit" | "discard" = "resume") {
    const key = pendingSubmission?.key;
    if (attemptRequest.current || submissionRunning.current) return;
    if (!key) {
      if (action === "discard") discardSavedDraft();
      return;
    }
    if (!connected) {
      if (action === "discard") setDiscardError("Reconnect to check the booking before discarding this draft.");
      return;
    }
    const controller = new AbortController();
    attemptRequest.current = controller;
    setError(null);
    setDiscardError(null);
    setAttemptCheck({ key, status: "checking" });
    try {
      const response = await fetch("/api/bookings/status", {
        cache: "no-store",
        headers: { "Idempotency-Key": key },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      });
      const data = await customerResponse<BookingSubmissionResult>(response, "We couldn’t check your booking. Try again.");
      if (controller.signal.aborted) return;
      if (data.booking?.id || action === "resume") {
        if (completeSubmission(data, true)) {
          setAttemptCheck(null);
          return;
        }
      }
      const checkoutId = checkoutIdFromUrl(data.checkoutUrl);
      if (action !== "resume" && (checkoutId || data.expired)) {
        const closed = checkoutId ? await closeCheckout(checkoutId, AbortSignal.any([controller.signal, AbortSignal.timeout(40_000)])) : null;
        if (controller.signal.aborted) return;
        if (closed?.bookingId) {
          setDraft(emptyDraft);
          setPendingSubmission(null);
          setRewardSelection(null);
          window.location.replace(`/?paymentBooking=${encodeURIComponent(closed.bookingId)}&type=${bookingType}`);
          return;
        }
        setAttemptCheck(null);
        if (action === "discard") discardSavedDraft();
        else {
          setPendingSubmission(null);
          refreshRewards();
          window.requestAnimationFrame(() => paymentSelect.current?.focus());
        }
        return;
      }
      if (data.expired) {
        setPendingSubmission(null);
        setAttemptCheck(null);
        setError("The payment session expired. Review your fare to start a new checkout.");
      } else if (data.pending) {
        setAttemptCheck({ key, status: "missing" });
        if (action === "discard") setDiscardError("Booking status is still unknown. Check again before discarding.");
        if (action === "edit") setError("Booking status is still unknown. Check again before changing payment.");
      } else {
        throw new Error("We couldn’t check your booking. Try again.");
      }
    } catch (failure) {
      if (controller.signal.aborted) return;
      setAttemptCheck({ key, status: "unavailable" });
      const message = failure instanceof Error && !["TypeError", "TimeoutError"].includes(failure.name)
        ? failure.message : "We couldn’t check your booking. Your draft is saved.";
      if (action === "discard") setDiscardError(message);
      else setError(message);
    } finally {
      if (attemptRequest.current === controller) attemptRequest.current = null;
    }
  }

  async function handleConfirmBooking() {
    setError(null);
    if (submissionRunning.current || attemptRequest.current || needsStatusCheck) return;
    if (!navigator.onLine || offlineAccess) { setError("Your draft is saved. Reconnect to get a current fare and confirm it."); return; }
    if (coverageError) { setError(coverageError); return; }
    if (!canEstimate() || !estimate || estimatedKey !== fareKey) {
      setError("Review your route and details, then wait for a current fare before confirming.");
      return;
    }
    if (selectedReward && !appliedReward) { setError("Choose an eligible voucher or continue without one."); return; }
    submissionRunning.current = true;
    setSubmitting(true);
    const timing = startBookingTiming("confirm");
    try {
      const body = JSON.stringify({
          routeQuote: estimate.routeQuote,
          paymentMethod: appliedReward?.due === 0 ? "CASH" : pendingOnline ? pendingPaymentMethod : paymentMethod,
          type: bookingType,
          passengers: isRide ? Number(passengers) : undefined,
          pickup: { lat: Number(pickupLat), lng: Number(pickupLng), label: pickupLabel },
          dropoff: { lat: Number(dropoffLat), lng: Number(dropoffLng), label: dropoffLabel },
          vehicleClass,
          cargoWeightKg: isRide ? undefined : Number(cargoWeightKg),
          cargoNotes: isRide ? undefined : cargoNotes || undefined,
          scheduledAt: pickupScheduleIso(scheduledAt),
          ...(selectedReward && appliedReward ? { reward: { voucherId: selectedReward.id, due: appliedReward.due } } : {}),
      });
      // Keep one key even after editing an interrupted request. If the
      // original write finishes late, the server returns that result or a conflict.
      const submission = { key: pendingSubmission?.key ?? crypto.randomUUID(), body };
      setAttemptCheck(null);
      setPendingSubmission(submission);
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": submission.key, ...timing.headers },
        body, signal: AbortSignal.timeout(30000),
      });
      timing.response(res);
      if (res.status === 409) {
        const conflict = await res.clone().json().catch(() => null);
        if (conflict?.code === "RATING_REQUIRED") {
          if (!pendingSubmission) setPendingSubmission(null);
          timing.finish("failed");
          onRatingRequired();
          return;
        }
        if (conflict?.code === "ACTIVE_PASSENGER_RIDE" || conflict?.code === "RIDE_CHECKOUT_PENDING") {
          onRideConflict();
        }
        if (conflict?.code === "BOOKING_ATTEMPT_CONFLICT") {
          throw new Error("The previous request has already been processed. Check its status here.");
        }
        setPendingSubmission(null);
        if (selectedReward) refreshRewards();
      } else if (res.status >= 400 && res.status < 500 && res.status !== 408 && !pendingSubmission) {
        setPendingSubmission(null);
      }
      const data = await customerResponse<BookingSubmissionResult>(res, "We couldn’t confirm your request. Check its status here. Your details are saved.");
      const result = completeSubmission(data);
      if (!result) throw new Error("We couldn’t confirm your booking. Check its status here. Your details are saved.");
      timing.finish(result);
    } catch (e) {
      timing.finish("failed");
      setError(e instanceof Error && e.name !== "TimeoutError" && e.name !== "TypeError" && e.message !== "Failed to fetch" ? e.message : "Connection interrupted. Check whether your booking went through. Your details are saved.");
    } finally {
      submissionRunning.current = false;
      setSubmitting(false);
    }
  }

  const v = VEHICLES[vehicleClass];
  const pickupChosen = !!area && !pickupIssue && !!pickupLabel && (!connected || !!(pickupLat && pickupLng));
  const dropoffChosen = !!area && !dropoffIssue && !!dropoffLabel && (!connected || !!(dropoffLat && dropoffLng));
  const stepLabels = ["Pickup", "Drop-off", "Details", "Review"];
  const mapIsPickup = mapTarget === "pickup";
  const locationTarget = step === 0 ? "pickup" : "dropoff";
  const pickingPickup = locationTarget === "pickup";
  const pickupPoint = pickupChosen && connected ? { lat: Number(pickupLat), lng: Number(pickupLng), label: pickupLabel } : undefined;
  const routePreview = step >= 2 && pickupPoint && dropoffChosen ? {
    pickup: pickupPoint,
    dropoff: { lat: Number(dropoffLat), lng: Number(dropoffLng), label: dropoffLabel },
  } : undefined;
  const roadPath = roadRoute?.key === geometryKey ? roadRoute.path : undefined;
  const hasRoad = !!roadPath && roadPath.length >= 2;
  const roadStatus = roadPath || !detailsValid ? "unavailable" : "loading";

  function selectPlace(target: "pickup" | "dropoff", place: PlaceValue) {
    setDraft(previous => target === "pickup"
      ? { ...previous, pickupLabel: place.label, pickupLat: String(place.lat), pickupLng: String(place.lng) }
      : { ...previous, dropoffLabel: place.label, dropoffLat: String(place.lat), dropoffLng: String(place.lng) });
  }

  function advanceLocation(target: "pickup" | "dropoff") {
    if (reviewDraft) returnToReview(true);
    else goToStep(target === "pickup" ? 1 : 2);
  }

  function confirmMapLocation(target: "pickup" | "dropoff", place: PlaceValue, zoom: number) {
    setPickerZoom(zoom);
    selectPlace(target, place);
    advanceLocation(target);
  }

  function locationFields(target: "pickup" | "dropoff") {
    const isPickup = target === "pickup";
    const name = isPickup ? "pickup" : "drop-off";
    const label = isPickup ? pickupLabel : dropoffLabel;
    const setLabel = isPickup ? setPickupLabel : setDropoffLabel;
    const id = isPickup ? "booking-pickup" : "booking-dropoff";
    const clearCoordinates = () => {
      setDraft(previous => isPickup ? { ...previous, pickupLat: "", pickupLng: "" } : { ...previous, dropoffLat: "", dropoffLng: "" });
    };
    return (
      <>
        <div className="flex items-center justify-between">
          <Label htmlFor={id} className="flex items-center gap-1.5 text-sm font-medium">
            <MapPin className={cn("h-4 w-4", isPickup ? "text-emerald-600" : "text-rose-600")} /> {isPickup ? "Pickup" : "Drop-off"}
          </Label>
          <Button type="button" size="sm" variant="ghost" disabled={!connected} onClick={() => fillCurrentLocation(target)} className="min-h-12 text-base">
            Use my location
          </Button>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {connected ? <PlaceAutocompleteInput
            id={id}
            onTextChange={setLabel}
            guidance={(isPickup ? pickupChosen : dropoffChosen) ? null : "Choose an address from the list."}
            placeholder={`Search ${name} address`}
            value={label}
            onInvalid={clearCoordinates}
            onChange={place => selectPlace(target, place)}
            required
          /> : <Input id={id} aria-label={`${isPickup ? "Pickup" : "Drop-off"} address`} className="sm:col-span-3" placeholder={`Type ${name} address or choose a saved place`} value={label} onChange={event => { setLabel(event.target.value); clearCoordinates(); }} />}
        </div>
        {!mobileBooking && savedPlacesFor(target)}
      </>
    );
  }

  function savedPlacesFor(target: "pickup" | "dropoff") {
    const [label, latitude, longitude] = target === "pickup" ? [pickupLabel, pickupLat, pickupLng] : [dropoffLabel, dropoffLat, dropoffLng];
    const place = label && latitude && longitude ? { label, lat: Number(latitude), lng: Number(longitude) } : null;
    return <SavedPlaces place={place} onSelect={saved => selectPlace(target, saved)} />;
  }

  function discardAction() {
    if (reviewDraft || !(pickupLabel || dropoffLabel || pendingSubmission)) return null;
    return <Button type="button" variant="ghost" className="min-h-12 justify-self-start px-2 text-destructive"
      disabled={submitting || attemptStatus === "checking"} onClick={() => { setDiscardError(null); setDiscardOpen(true); }}>
      Discard draft
    </Button>;
  }

  function pickerPanel(target: "pickup" | "dropoff", panel: LocationPickerPanel) {
    const isPickup = target === "pickup";
    const name = isPickup ? "pickup" : "drop-off";
    const label = isPickup ? pickupLabel : dropoffLabel;
    const chosen = isPickup ? pickupChosen : dropoffChosen;
    const title = panel.resolvingPin ? "Looking up address…" : panel.pinLabel ?? (chosen ? label : panel.mapAvailable ? "Move the map to drop a pin" : `Enter a ${name} address`);
    return (
      <section key={target} className={bookingStyles.pickerSheet} aria-label={`Choose ${name}`}>
        <div className={bookingStyles.pickerBody}>
          <div className="flex items-center justify-between gap-2">
            <h2 className={bookingStyles.sheetTitle}>Choose {name}</h2>
            {isPickup && discardAction()}
          </div>
          <details className={bookingStyles.addressDetails}>
            <summary className={bookingStyles.addressSummary}>
              <span className={bookingStyles.addressIcon} aria-hidden="true">{isPickup ? <MapPin /> : <Flag />}</span>
              <span className={bookingStyles.addressText}>
                <strong aria-live="polite">{title}</strong>
                <span>{chosen || panel.pinLabel ? "Search or use a saved place" : "Pangasinan · Search addresses"}</span>
              </span>
              <ChevronDown className={bookingStyles.addressChevron} aria-hidden="true" />
            </summary>
            <div className="space-y-3 pt-3">
              {isPickup && !reviewDraft && resumingDraft && connected && <p role="status" className="text-sm text-muted-foreground">Draft restored.</p>}
              {locationFields(target)}
              {chosen && panel.confirmButton && <Button type="button" className="w-full" variant="outline" onClick={() => advanceLocation(target)}>Use selected address</Button>}
            </div>
          </details>
          {savedPlacesFor(target)}
          {panel.coverageWarning && <p role="status" className="text-sm text-destructive">{panel.coverageWarning}</p>}
        </div>
        {panel.confirmButton ?? (
          <Button type="button" className={bookingStyles.primaryAction} disabled={!chosen} onClick={() => advanceLocation(target)}>
            {reviewDraft ? "Save changes" : isPickup ? "Next: drop-off" : "Next: details"}
          </Button>
        )}
      </section>
    );
  }


  function routeSummary() {
    return (
    <section aria-label="Route summary" className="space-y-1 rounded-xl border px-3 py-2 sm:space-y-3 sm:p-3">
      {([
        { label: "Pickup", address: pickupLabel, editStep: 0, color: "text-emerald-600" },
        { label: "Drop-off", address: dropoffLabel, editStep: 1, color: "text-rose-600" },
      ] as const).map(place => <div key={place.label} className="flex items-start gap-2">
        <MapPin className={`mt-1 h-4 w-4 shrink-0 ${place.color}`} />
        <div className="min-w-0 flex-1"><p className="text-sm text-muted-foreground">{place.label}</p><p className="break-words text-sm [overflow-wrap:anywhere]">{place.address}</p></div>
        <Button type="button" variant="ghost" size="sm" disabled={submitting || attemptStatus === "checking"} aria-label={`Edit ${place.label.toLowerCase()}`} onClick={() => editFromReview(place.editStep)} className="min-h-12 px-3 text-sm">Edit</Button>
      </div>)}
    </section>
    );
  }

  function voucherPicker() {
    if (rewards && !rewards.enabled && !selectedReward) return null;
    const hasVouchers = voucherChoices.length > 0;
    const checking = rewardStatus === "checking";
    const failed = connected && rewardStatus === "reconnecting";
    if (!hasVouchers && !selectedReward && !failed && (!checking || rewards)) return null;
    const available = voucherChoices.filter(choice => choice.quote);
    const unavailable = voucherChoices.filter(choice => !choice.quote);
    const placeholder = selectedReward ? "No voucher"
      : available.length ? `Choose a voucher (${available.length})`
      : estimate ? "No eligible vouchers" : "Waiting for fare";
    const invalid = !!selectedReward && !appliedReward && !!estimate;
    const hint = invalid ? selectedChoice?.reason ?? (checking ? "Checking voucher…" : "Voucher unavailable. Choose another or remove it.")
      : selectedReward && !estimate ? "Waiting for fare"
      : !available.length && unavailable.length === 1 ? `${unavailable[0].title} · ${unavailable[0].reason}`
      : null;
    return (
      <div className="space-y-1.5 text-sm">
        {(hasVouchers || selectedReward) && <>
          <Label htmlFor="booking-reward">Voucher</Label>
          <select
            id="booking-reward"
            className="min-h-12 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-base"
            aria-describedby={hint ? "booking-reward-hint" : undefined}
            aria-invalid={invalid}
            value={selectedReward?.id ?? ""}
            disabled={submitting || pendingOnline || needsStatusCheck}
            onChange={event => {
              setRewardSelection(available.find(({ voucher }) => voucher.id === event.target.value)?.voucher ?? null);
              setError(null);
            }}
          >
            <option value="">{placeholder}</option>
            {selectedReward && !selectedChoice && <option disabled value={selectedReward.id}>{REWARD_STORE[selectedReward.sku]?.title ?? "Saved voucher"}</option>}
            {available.map(({ voucher, title }) => <option key={voucher.id} value={voucher.id}>{title}</option>)}
            {unavailable.map(({ voucher, title, reason }) => <option disabled key={voucher.id} value={voucher.id}>{title} · {reason}</option>)}
          </select>
          {hint && <p id="booking-reward-hint" role="status" className="text-muted-foreground">{hint}</p>}
        </>}
        {checking && !rewards && !selectedReward && <p role="status" className="text-muted-foreground">Checking vouchers…</p>}
        {failed && <div className="flex items-center justify-between gap-2">
          <span role="status">Couldn’t refresh vouchers.</span>
          <Button type="button" variant="ghost" disabled={submitting || needsStatusCheck} onClick={refreshRewards}>Retry</Button>
        </div>}
        {appliedReward && estimate && <dl className="space-y-1 tabular-nums">
          <div className="flex justify-between gap-3"><dt>Original fare</dt><dd>{formatPeso(estimate.fare.totalFare)}</dd></div>
          <div className="flex justify-between gap-3"><dt>Voucher</dt><dd>−{formatPeso(appliedReward.discount)}</dd></div>
        </dl>}
      </div>
    );
  }

  function paymentOptions() {
    if (!pendingOnline && appliedReward?.due === 0) return <p className="text-sm font-medium">Covered by voucher</p>;
    return <div className="space-y-1.5">
      <Label htmlFor="payment-method">Payment method</Label>
      <select id="payment-method" ref={paymentSelect} className="min-h-12 w-full rounded-lg border border-input bg-background px-3 text-base" value={pendingOnline ? pendingPaymentMethod : paymentMethod} disabled={submitting || attemptStatus === "checking" || pendingOnline || needsStatusCheck} onChange={event => { setPaymentMethod(event.target.value); setError(null); }}>
        <option value="CASH">{isRide ? "Cash — pay your driver" : "Cash — pay at drop-off"}</option><option value="DEMO_GCASH">GCash (test mode)</option><option value="DEMO_MAYA">Maya (test mode)</option><option value="DEMO_BANK">Card (test mode)</option>
      </select>
      {pendingOnline
        ? <Button type="button" variant="outline" className="min-h-12" disabled={!connected || attemptStatus === "checking"} onClick={() => void handleCheckBooking("edit")}>Change payment method</Button>
        : paymentMethod !== "CASH" && <p className="text-sm text-muted-foreground">Simulated payment. No money charged.</p>}
    </div>;
  }

  const reviewFeedback = step === 3 && <>
      {!connected && <p id="booking-reconnect-hint" role="status" className="text-sm text-muted-foreground">{needsStatusCheck ? "Reconnect to check your booking. Draft saved." : "Reconnect to get a fare. Draft saved."}</p>}
      {connected && !submitting && attemptCheck && attemptStatus === "missing" && <p role="status" className="text-sm text-muted-foreground">Booking not found. Confirm to retry.</p>}
      {connected && !estimate && !error && !submitting && !needsStatusCheck && canEstimate() && (estimateError && !estimating ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="flex items-start gap-2 text-sm text-destructive"><AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />{estimateError}</p>
          <Button type="button" size="sm" variant="outline" disabled={fareRetrySeconds > 0} onClick={() => void fetchEstimate()}>{fareRetrySeconds > 0 ? `Retry fare in ${fareRetrySeconds}s` : "Retry fare"}</Button>
        </div>
      ) : <SlowRequestFeedback initialMessage="Getting your fare…" message="Still getting your fare…" />)}
      {error && /fare.*refresh|refresh.*fare/i.test(error) && <Button type="button" variant="outline" disabled={estimating || submitting} onClick={()=>void fetchEstimate()}>Refresh fare</Button>}
  </>;

  return (
    <form
      onSubmit={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        // Only the explicit confirmation action submits a booking.
        if (e.key === "Enter" && !(e.target as HTMLElement).closest("a, button, summary, select, textarea")) e.preventDefault();
      }}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      {!mapTarget && locationFeedback && ((step === 0 && locationFeedback.target === "pickup") || (step === 1 && locationFeedback.target === "dropoff")) && <p role="status" className="mx-4 rounded-xl border bg-muted/30 p-3 text-sm sm:mx-6">{locationFeedback.message}</p>}
      {mobileBooking && <Button type="button" size="icon" variant="outline" className={bookingStyles.headerBack} onClick={goBack} disabled={submitting || attemptStatus === "checking"} aria-label={reviewDraft ? "Cancel edit" : step === 0 ? "Back to booking dashboard" : "Back to previous step"}><ArrowLeft /></Button>}
      {/* Step indicator */}
      <div aria-label="Booking progress" className={cn("grid shrink-0 grid-cols-4 gap-1 border-b px-4 py-3 text-sm font-medium text-muted-foreground sm:px-6", bookingStyles.progress)}>
        {stepLabels.map((label, i) => {
          const complete = i < step || (reviewDraft !== null && i < 3 && i !== step);
          return (
          <div key={label} aria-current={i === step ? "step" : undefined} className={cn("flex justify-center", bookingStyles.progressItem)}>
            <span
              className={`flex flex-col items-center gap-1 whitespace-nowrap sm:flex-row ${i === step ? "text-foreground" : ""}`}
            >
              <span
                data-step-state={complete ? "complete" : i === step ? "current" : "upcoming"}
                className={cn("flex h-5 w-5 items-center justify-center rounded-full text-[11px]", bookingStyles.stepNumber,
                  complete
                    ? "bg-primary text-primary-foreground"
                    : i === step
                      ? "border-2 border-primary text-primary"
                      : "border text-muted-foreground"
                )}
              >
                {complete ? <CheckCircle2 className="h-3.5 w-3.5" /> : i + 1}
              </span>
              {label}
            </span>
          </div>
          );
        })}
      </div>

      {mapTarget ? (
        <div ref={stepContent} role="region" aria-label={mapIsPickup ? "Pickup map" : "Drop-off map"} tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
          <LocationMap
            key={mapTarget}
            initialZoom={pickerZoom}
            pickupReference={mapIsPickup ? undefined : pickupPoint}
            restrictToServiceArea
            lat={Number(mapIsPickup ? pickupLat : dropoffLat) || null}
            lng={Number(mapIsPickup ? pickupLng : dropoffLng) || null}
            pinColor={mapIsPickup ? "#16a34a" : "#dc2626"}
            confirmLabel={mapIsPickup ? "Use this pickup" : "Use this drop-off"}
            selectedLabel={mapIsPickup ? pickupLabel : dropoffLabel}
            onBackToSearch={() => setPinPicker(null)}
            onConfirm={(place, zoom) => confirmMapLocation(mapTarget, place, zoom)}
          />
        </div>
      ) : (
      <>
      <div ref={stepContent} role="region" aria-label={stepLabels[step]} tabIndex={-1} className={mobileBooking ? bookingStyles.stage : "min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 outline-none sm:px-6"}>
      {(!mobileBooking || reviewDraft || (!connected && step < 3) || coverageError || !area) && <div className={mobileBooking ? bookingStyles.notices : "space-y-4"}>
      {reviewDraft && <p role="status" className="text-sm font-medium">Editing {stepLabels[step].toLowerCase()}</p>}
      {!mobileBooking && step === 0 && !reviewDraft && resumingDraft && connected && <p role="status" className="text-sm text-muted-foreground">Draft restored.</p>}
      {!connected && step < 3 && <p role="status" className="rounded-lg border bg-muted/30 p-3 text-sm">Offline. Draft saved.</p>}
      {coverageError && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{coverageError}</p>}
      {!area && <p role="status" className="text-sm text-muted-foreground">{coverageFailed ? "Couldn’t check coverage. Refresh to retry." : "Checking service area…"}</p>}


      {coverageError && <details className="text-sm text-muted-foreground"><summary className="min-h-12 cursor-pointer py-3">Service coverage</summary><p>Fetch-It serves supported locations in Pangasinan. Coverage data from <a className="underline" href="https://www.geoboundaries.org/api/current/gbOpen/PHL/ADM2/" target="_blank" rel="noreferrer">geoBoundaries / OCHA</a> and <a className="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>. <a className="underline" href="/service-area-data.json" target="_blank" rel="noreferrer">Coverage data (ODbL)</a></p></details>}
      </div>}

      {!mobileBooking && step < 2 && (
        <div className="space-y-3">
          {locationFields(locationTarget)}
          {pickingPickup && discardAction()}
          {connected && <Button type="button" variant="outline" className="w-full" onClick={() => setPinPicker(locationTarget)}><MapPin />Choose on map</Button>}
        </div>
      )}

      {/* Keep the map and its tiles mounted from pickup through the route preview. */}
      {connected && ((mobileBooking && step < 2) || routePreview) && (
        <LocationMap
          restrictToServiceArea
          animatePin={mobileBooking}
          initialZoom={pickerZoom}
          routePreview={routePreview}
          pickupReference={step === 1 ? pickupPoint : undefined}
          routeColor={isRide ? RIDE_ROUTE_COLOR : undefined}
          roadPath={hasRoad ? roadPath : undefined}
          roadStatus={routePreview && !hasRoad ? roadStatus : undefined}
          previewDropoffAddress={step === 1}
          selectedLabel={pickingPickup ? pickupLabel : dropoffLabel}
          lat={Number(pickingPickup ? pickupLat : dropoffLat) || null}
          lng={Number(pickingPickup ? pickupLng : dropoffLng) || null}
          pinColor={pickingPickup ? "#16a34a" : "#bd4c1d"}
          confirmLabel={pickingPickup ? "Use this pickup" : "Use this drop-off"}
          className={mobileBooking ? cn(bookingStyles.mapFrame, routePreview && bookingStyles.routeMapFrame) : "space-y-3"}
          mapClassName={mobileBooking ? bookingStyles.mapViewport : "h-[clamp(16rem,42dvh,30rem)]"}
          renderPickerPanel={mobileBooking && step < 2 ? panel => pickerPanel(locationTarget, panel) : undefined}
          pickerButtonClassName={bookingStyles.primaryAction}
          onConfirm={(place, zoom) => confirmMapLocation(locationTarget, place, zoom)}
        />
      )}
      {mobileBooking && step < 2 && !connected && pickerPanel(locationTarget, { mapAvailable: false })}

      {/* Step 2: Booking details */}
      {step === 2 && (
        <div className={cn("space-y-4", mobileBooking && bookingStyles.tripSheet, mobileBooking && MOBILE_BOOKING_SHEET_REVEAL)}>
          {mobileBooking && <h2 className={bookingStyles.sheetTitle}>{isRide ? "Ride details" : "Delivery details"}</h2>}
          {connected && !coverageError && (!pickupChosen || !dropoffChosen) && <p className="rounded-lg border bg-muted/30 p-3 text-sm">Confirm both addresses first.</p>}
          <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] sm:grid-cols-2 gap-4 [&>*]:min-w-0", bookingStyles.detailFields)}>
            <div className="space-y-2">
              <Label htmlFor="vc">Vehicle</Label>
              <Select value={vehicleClass} onValueChange={(v) => setVehicleClass(v as VehicleClass)}>
                <SelectTrigger id="vc"><SelectValue>{v?.label}</SelectValue></SelectTrigger>
                <SelectContent>
                  {VEHICLE_LIST.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.label} · {isRide ? `${PASSENGER_CAPACITY[v.id]} passenger${PASSENGER_CAPACITY[v.id] === 1 ? "" : "s"}` : `up to ${v.capacityKg} kg`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="booking-size">{isRide ? "Passengers" : "Package weight (kg)"}</Label>
              <Input
                id="booking-size"
                type="number"
                inputMode={isRide ? "numeric" : "decimal"}
                aria-describedby="booking-size-guidance"
                aria-invalid={isRide ? !Number.isInteger(Number(passengers)) || Number(passengers) < 1 || Number(passengers) > passengerCapacity : !Number.isFinite(Number(cargoWeightKg)) || Number(cargoWeightKg) <= 0 || Number(cargoWeightKg) > v.capacityKg}
                step={isRide ? "1" : "0.1"}
                min={isRide ? "1" : "0.1"}
                max={isRide ? passengerCapacity : v.capacityKg}
                value={isRide ? passengers : cargoWeightKg}
                onChange={(e) => isRide ? setPassengers(e.target.value) : setCargoWeightKg(e.target.value)}
                required
              />
              <p id="booking-size-guidance" className="text-sm text-muted-foreground">
                {isRide ? (passengerCapacity === 1 ? "1 passenger only." : `1–${passengerCapacity} passengers.`) : `Up to ${v.capacityKg} kg.`}
              </p>
              {isRide && (!Number.isInteger(Number(passengers)) || Number(passengers) < 1 || Number(passengers) > passengerCapacity) && (
                <p className="text-sm text-destructive">Choose 1{passengerCapacity > 1 ? `–${passengerCapacity}` : ""} passenger{passengerCapacity > 1 ? "s" : ""} for {v.label}, or choose a larger vehicle.</p>
              )}
              {!isRide && v && Number(cargoWeightKg) > v.capacityKg && (
                <p className="text-sm text-destructive">
                  Choose a larger vehicle.
                </p>
              )}
            </div>
          </div>

          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] sm:grid-cols-2 gap-4 [&>*]:min-w-0">
            <div className="space-y-2">
              <Label htmlFor="pickup-timing">Pickup time</Label>
              <select id="pickup-timing" className="min-h-12 w-full rounded-md border border-input bg-background p-3 text-base md:text-sm focus-visible:outline-2 focus-visible:outline-ring" value={scheduledAt ? "LATER" : "NOW"} onChange={event => setScheduledAt(event.target.value === "NOW" ? "" : pickupScheduleInput(new Date(Date.now() + 30 * 60_000)))}><option value="NOW">Now</option><option value="LATER">Schedule for later</option></select>
              {scheduledAt && <><Label htmlFor="scheduled">Date and time (Philippine time)</Label><Input
                id="scheduled"
                type="datetime-local"
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
                min={pickupScheduleInput(new Date(Date.now() + 60_000))}
              /><p className="text-sm text-muted-foreground">Matching starts at pickup time.</p>{!scheduleValid && <p role="alert" className="text-sm text-destructive">Choose a future pickup time or select Now.</p>}</>}
            </div>
            {!isRide && <details className="space-y-2 sm:col-span-2">
              <summary className="cursor-pointer py-3 text-sm font-medium">Add handling instructions (optional){cargoNotes ? " · Added" : ""}</summary>
              <Label htmlFor="notes" className="sr-only">Handling instructions</Label>
              <Input
                id="notes"
                value={cargoNotes}
                onChange={(e) => setCargoNotes(e.target.value)}
                placeholder="Fragile · handle with care"
              />
            </details>}
          </div>

        </div>
      )}

      {/* Step 3: Review and payment */}
      {step === 3 && (
        <div className={cn("space-y-2.5 sm:space-y-4", mobileBooking && bookingStyles.tripSheet, mobileBooking && MOBILE_BOOKING_SHEET_REVEAL)}>
          {mobileBooking && <h2 className={bookingStyles.sheetTitle}>Review booking</h2>}
          {!mobileBooking && routeSummary()}
          {paymentOptions()}
          {mobileBooking && reviewFeedback}
          {voucherPicker()}
          <section aria-label="Booking details summary" className={cn("rounded-xl bg-muted/30 p-3", bookingStyles.reviewCard)}>
            <div className="flex items-start justify-between gap-2">
              {mobileBooking && <span className={bookingStyles.addressIcon} aria-hidden="true"><ServiceIcon /></span>}
              <div className="min-w-0 flex-1 space-y-1 text-sm">
                <p className="font-medium">{v.label} · {isRide ? `${passengers} passenger${Number(passengers) === 1 ? "" : "s"}` : `${cargoWeightKg} kg`}</p>
                <p className="text-muted-foreground">{scheduledAt ? `Pickup ${formatPickupSchedule(pickupScheduleIso(scheduledAt)!)} Philippine time` : "Pickup now"}</p>
                {!scheduleValid && <p role="alert" className="text-destructive">Pickup time has passed. Choose a new time.</p>}
                {!isRide && cargoNotes && <p className="break-words text-muted-foreground [overflow-wrap:anywhere]">{cargoNotes}</p>}
              </div>
              <Button type="button" variant="ghost" size="sm" disabled={submitting || attemptStatus === "checking"} aria-label="Edit booking details" onClick={() => editFromReview(2)} className="min-h-12 px-3 text-sm">Edit</Button>
            </div>
          </section>

          {estimate && <BookingFareBreakdown estimate={estimate} bookingType={bookingType} pricedPassengers={isRide && vehicleClass === "TRICYCLE" ? Number(passengers) : 1} />}
          {mobileBooking && routeSummary()}
          {discardAction()}

        </div>
      )}
      </div>

      {/* Navigation */}
      {(!mobileBooking || step >= 2) && <div key={mobileBooking ? step : undefined} className={cn("shrink-0 space-y-3 border-t bg-background px-4 py-3 sm:px-6", bookingStyles.footer, mobileBooking && MOBILE_BOOKING_SHEET_REVEAL)}>
      {step === 3 && <div className="flex items-baseline justify-between gap-2" role="status"><span className="text-sm font-medium">{appliedReward ? "Amount due" : "Estimated fare"}</span><strong className="text-xl tabular-nums">{estimate ? formatPeso(appliedReward?.due ?? estimate.fare.totalFare) : "—"}</strong></div>}
      {step === 3 && error && <p role="alert" className="flex items-start gap-2 text-sm text-destructive"><AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />{error}</p>}
      {!mobileBooking && reviewFeedback}
      {submitting && <SlowRequestFeedback message="Still sending your booking. Keep this screen open." />}
      <DialogFooter className="grid grid-cols-[auto_minmax(0,1fr)] gap-2 sm:flex sm:flex-row sm:justify-between">
        <Button
          type="button"
          variant="outline"
          disabled={submitting || attemptStatus === "checking"}
          onClick={goBack}
          className={mobileBooking ? "hidden" : undefined}
        >
          {reviewDraft ? "Cancel edit" : step === 0 ? "Cancel" : "Back"}
        </Button>
        {step < 3 ? (
          <Button
            type="button"
            className={mobileBooking ? bookingStyles.primaryAction : undefined}
            aria-describedby={connected && step < 2 && !(step === 0 ? pickupChosen : dropoffChosen) ? `booking-${step === 0 ? "pickup" : "dropoff"}-guidance` : undefined}
            disabled={step === 0 ? !pickupChosen : step === 1 ? !dropoffChosen : !pickupChosen || !dropoffChosen || !detailsValid}
            onClick={() => reviewDraft ? returnToReview(true) : goToStep((step + 1) as 1 | 2 | 3)}
          >
            {reviewDraft ? "Save changes" : step === 2 ? "Review booking" : step === 0 ? "Next: drop-off" : "Next: details"}
          </Button>
        ) : needsStatusCheck && !submitting ? (
          <Button type="button" className={cn("min-h-14 min-w-0 px-3 text-base", mobileBooking && bookingStyles.primaryAction)} onClick={() => void handleCheckBooking()} disabled={!connected || attemptStatus === "checking"} aria-describedby={connected ? undefined : "booking-reconnect-hint"}>
            {attemptStatus === "checking" ? <><FetchItLoader className="h-4 w-4" /><span role="status">Checking status…</span></> : "Check booking status"}
          </Button>
        ) : (
          <Button type="button" className={cn("min-h-14 min-w-0 px-3 text-base", mobileBooking && bookingStyles.primaryAction)} onClick={handleConfirmBooking} disabled={!connected || submitting || estimating || !estimate || estimatedKey !== fareKey || !canEstimate()} aria-describedby={connected ? undefined : "booking-reconnect-hint"}>
            {submitting ? <FetchItLoader className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
            {submitting ? "Submitting…" : appliedReward?.due === 0 || (pendingOnline ? pendingPaymentMethod : paymentMethod) === "CASH" ? "Confirm booking" : "Continue to payment"}
          </Button>
        )}
      </DialogFooter>
      </div>}
      </>
      )}
      <DiscardDraftDialog open={discardOpen} onOpenChange={setDiscardOpen} onDiscard={() => void handleCheckBooking("discard")} busy={discardOpen && attemptStatus === "checking"} error={discardError} />
    </form>
  );
}

function BookingFareBreakdown({ estimate, bookingType, pricedPassengers }: {
  estimate: BookingFareEstimate;
  bookingType: BookingType;
  pricedPassengers: number;
}) {
  const { fare, vehicle } = estimate;
  const includedKm = vehicle?.includedKm ?? 0;
  const baseLabel = includedKm > 0
    ? estimate.distanceKm >= includedKm ? `First ${includedKm} km` : `Base fare · up to ${includedKm} km`
    : "Base fare";
  const perKm = vehicle?.perKm;
  const distanceRate = perKm !== undefined && perKm === vehicle?.longHaulPerKm ? ` × ${formatPeso(perKm)}/km` : "";
  const distanceLabel = includedKm > 0 ? `Next ${fare.billableKm} km` : `Distance (${fare.billableKm} km)`;
  const passengerLabel = pricedPassengers > 1 ? ` · ${pricedPassengers} passengers` : "";

  return <details className="rounded-xl border px-3">
    <summary className="min-h-12 cursor-pointer py-3 text-sm font-medium">Fare breakdown</summary>
    <div className="space-y-3 pb-3">
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
      <span>{estimate.distanceKm} km · {estimate.routingSource === "openrouteservice" ? "Road route" : "Estimated distance"}</span>
      <span className="flex items-center gap-1"><Clock aria-hidden="true" className="h-3.5 w-3.5" /> {routeTimeLabel(bookingType)}: about {estimate.etaMinutes} min</span>
    </p>
    <dl className="space-y-2 border-t pt-3 text-sm">
      <FareLine label={baseLabel + passengerLabel} amount={fare.baseFare} />
      {(fare.billableKm > 0 || fare.distanceFare > 0) && <FareLine label={distanceLabel + distanceRate + passengerLabel} amount={fare.distanceFare} />}
      {bookingType === "DELIVERY" && fare.chargeableKg > 0 && <FareLine label={`Extra weight (${fare.chargeableKg} kg)`} amount={fare.weightFare} />}
      {fare.surgeFare > 0 && <FareLine label="Busy-period charge" amount={fare.surgeFare} />}
      {fare.minimumAdjustment > 0 && <FareLine label="Minimum fare adjustment" amount={fare.minimumAdjustment} />}
      {!!fare.bookingFee && <FareLine label="Booking fee" amount={fare.bookingFee} />}
    </dl>
    </div>
  </details>;
}

function FareLine({ label, amount }: { label: string; amount: number }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="min-w-0 text-muted-foreground">{label}</dt>
      <dd className="shrink-0 font-medium tabular-nums">{formatPeso(amount)}</dd>
    </div>
  );
}

// ------------------------------ Tracking view ------------------------------
function TrackingView({
  updatesPaused = false,
  booking,
  onClose,
  onUpdated,
  onCancelled,
}: {
  updatesPaused?: boolean;
  onCancelled?: () => void;
  booking: Booking;
  onClose: () => void;
  onUpdated: (u: Partial<Booking>) => void;
}) {
  // Live state for status / location
  const status = booking.status;
  const [riderLat, setRiderLat] = useState<number | null>(booking.trackingUpdates?.[0]?.lat ?? null);
  const [riderLng, setRiderLng] = useState<number | null>(booking.trackingUpdates?.[0]?.lng ?? null);
  const [lastGpsAt, setLastGpsAt] = useState<string | null>(booking.trackingUpdates?.[0]?.createdAt ?? null);
  const [eta, setEta] = useState<number | null>(booking.etaMinutes);
  const { location: customerLocation, message: locationMessage, canRetry, retry } = useRideLocation(
    ["ACCEPTED", "PICKED_UP", "IN_TRANSIT"].includes(status),
  );

  const pickup = { lat: booking.pickupLat, lng: booking.pickupLng };
  const dropoff = { lat: booking.dropoffLat, lng: booking.dropoffLng };

  const updateCallback = useRef(onUpdated);
  useEffect(() => { updateCallback.current = onUpdated; }, [onUpdated]);

  // Socket events update status only. Location comes from native ticket
  // updates returned by the authenticated booking API below.
  useEffect(() => {
    if (!booking.riderId) return;
    let cancelled = false;
    let cleanup: (() => void) | null = null;
    (async () => {
      const { getTrackingSocket } = await import("@/lib/socket");
      const socket = getTrackingSocket();
      if (!socket || cancelled) return;
      socket.emit("subscribe", { bookingId: booking.id });
      const onStatus = (data: { bookingId: string; status: BookingStatus }) => {
        if (data.bookingId !== booking.id) return;
        updateCallback.current({ status: data.status });
      };
      socket.on("status:change", onStatus);
      cleanup = () => {
        socket.off("status:change", onStatus);
      };
    })();
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [booking.id, booking.riderId]);

  useTrackingUpdates<Booking>(booking.id, (updated) => {
    if (updated.etaMinutes !== undefined) setEta(updated.etaMinutes);
    setRiderLat(updated.trackingUpdates?.[0]?.lat ?? null);
    setRiderLng(updated.trackingUpdates?.[0]?.lng ?? null);
    setLastGpsAt(updated.trackingUpdates?.[0]?.createdAt ?? null);
    onUpdated(updated);
  });

  const isDelivered = status === "DELIVERED";
  const proofs = booking.deliveryProofs ?? [];
  const sigProof = proofs.find((p) => p.proofType === "SIGNATURE");
  const photoProof = proofs.find((p) => p.proofType === "PHOTO" && p.photoUrl);
  const [routeOpen, setRouteOpen] = useState(false);
  const otpProof = proofs.find((p) => p.proofType === "OTP" && p.verifiedAt);

  const terminal = isDelivered || status === "CANCELLED";
  const routeChange = useBookingRouteChange(booking.id, !!booking.riderId && !!routeChangeLeg(status));
  const routeMap = <div className="space-y-2">
      <RouteChangeRequest change={routeChange} disabled={!!updatesPaused} vehicleClass={booking.vehicleClass}/>
      {/* Map */}
      <div className="relative rounded-xl overflow-hidden border bg-gradient-to-br from-amber-50 via-orange-50 to-amber-100 dark:from-amber-950/30 dark:via-orange-950/30 dark:to-amber-900/30 aspect-[16/10]">
        <LiveTrackingMap
          showLiveStatus={!terminal}
          vehicleClass={booking.vehicleClass}
          currentRoute={routeChange.latest?.currentRoute?.coordinates ?? routeChange.approved?.route.coordinates}
          proposedRoute={routeChange.latest?.status === 'PENDING' ? routeChange.latest.route.coordinates : undefined}
          pickup={pickup}
          dropoff={dropoff}
          rider={
            !terminal && riderLat != null && riderLng != null ? { lat: riderLat, lng: riderLng } : null
          }
          riderName={booking.rider?.name}
          customer={customerLocation}
        />
      </div>
      {locationMessage && <p role="status" className="text-xs text-muted-foreground">{locationMessage}</p>}
      {canRetry && <Button type="button" variant="outline" className="min-h-12" onClick={retry}>Retry my location</Button>}
      {!terminal && updatesPaused ? <p role="status" className="text-sm font-medium text-amber-800 dark:text-amber-200">Live location paused.</p> : !terminal && lastGpsAt && (
        <p className="text-xs text-muted-foreground">
          {locationUpdateLabel(lastGpsAt)}
        </p>
      )}
    </div>;
  const routeDetails = <div className="space-y-4">
      {!terminal && eta != null && <p className="text-sm text-muted-foreground">{routeTimeLabel("DELIVERY")} · about {eta} min</p>}
      {/* Rider card */}
      {booking.rider && (
        <Card className="border">
          <CardContent className="py-4 flex items-center gap-3">
            <div className="grid place-items-center h-12 w-12 rounded-full bg-primary/15 text-primary">
              <Truck className="h-5 w-5" />
            </div>
            <div className="flex-1 min-w-0">
              <RiderProfile bookingId={booking.id} {...booking.rider} type={booking.type} />
              <p className="text-sm text-muted-foreground break-words">{VEHICLES[booking.vehicleClass]?.label} · {booking.rider.vehiclePlate || "Plate not set"}</p>
            </div>
            {booking.rider.phone && (
                <Button asChild size="icon" variant="outline" className="h-12 w-12 shrink-0">
                  <a href={`tel:${booking.rider.phone}`} aria-label={`Call ${booking.rider.name}`}>
                  <Phone className="h-4 w-4" />
                  </a>
                </Button>
            )}
          </CardContent>
        </Card>
      )}

      {/* Itinerary */}
      <div className="space-y-2 text-sm">
        <div className="flex items-start gap-2">
          <div className="grid place-items-center h-6 w-6 rounded-full bg-emerald-100 text-emerald-700 mt-0.5">
            <span className="h-2 w-2 rounded-full bg-emerald-600" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground">Pickup</p>
            <p className="font-medium [overflow-wrap:anywhere]">{booking.pickupLabel}</p>
          </div>
        </div>
        <div className="ml-3 border-l-2 border-dashed border-border h-3" />
        <div className="flex items-start gap-2">
          <div className="grid place-items-center h-6 w-6 rounded-full bg-rose-100 text-rose-700 mt-0.5">
            <span className="h-2 w-2 rounded-full bg-rose-600" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground">Drop-off</p>
            <p className="font-medium [overflow-wrap:anywhere]">{booking.dropoffLabel}</p>
          </div>
        </div>
      </div>

  </div>;

  if (isDelivered) {
    return <BookingActions booking={booking} readOnly={updatesPaused} completedDelivery={{
      receipt: <DeliveryReceipt key={booking.id} bookingId={booking.id} />,
      details: <>
        <details className="group border-b">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
            Proof of delivery <ChevronDown className="size-4 shrink-0 text-muted-foreground group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="space-y-3 px-4 pb-4 text-sm">
            {photoProof?.photoUrl ? <DeliveryPhotoPreview key={photoProof.id} src={photoProof.photoUrl} bookingRef={booking.refCode} /> : <p className="text-muted-foreground">No delivery photo.</p>}
            {sigProof?.signatureSvg ? <figure className="space-y-2">
              <figcaption className="text-muted-foreground">Recipient signature</figcaption>
              <img
                className="h-24 w-full rounded-lg border bg-white object-contain p-2"
                alt="Recipient signature"
                src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg viewBox="0 0 300 100" xmlns="http://www.w3.org/2000/svg">${sigProof.signatureSvg}</svg>`)}`}
              />
            </figure> : <p className="text-muted-foreground">{sigProof ? "Signature recorded." : "No signature."}</p>}
            {otpProof && <p className="text-muted-foreground">Drop-off code verified.</p>}
          </div>
        </details>
        <details open={routeOpen} onToggle={event => setRouteOpen(event.currentTarget.open)} className="group border-b">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
            Delivery details &amp; route <ChevronDown className="size-4 shrink-0 text-muted-foreground group-open:rotate-180" aria-hidden="true" />
          </summary>
          {routeOpen && <div className="space-y-4 px-4 pb-4"><BookingTimeline status={status} type="DELIVERY" hideStatus />
            {routeMap}{routeDetails}
          </div>}
        </details>
      </>,
    }} />;
  }

  return (
    <div className="space-y-4">
      <BookingWaitStatus key={booking.id} booking={{ ...booking, status }} updatesPaused={updatesPaused} readOnly={updatesPaused} onUpdated={onUpdated} onCancelled={onCancelled} showPayment showAccepted />
      {!isAwaitingAcceptance(status) && status !== "ACCEPTED" && status !== "CANCELLED" && <BookingTimeline compact showStages={false} status={status} type="DELIVERY" />}
      {routeMap}
      <BookingActions booking={booking} readOnly={updatesPaused} hidePayment={!!bookingPaymentFeedback(booking) && (isAwaitingAcceptance(status) || status === "ACCEPTED" || status === "CANCELLED")} />
      <details className="rounded-2xl border bg-card px-4"><summary className="min-h-12 cursor-pointer py-3 font-semibold">Delivery details</summary><div className="space-y-4 pb-4">{routeDetails}{status !== "CANCELLED" && <BookingTimeline status={status} type="DELIVERY" hideStatus />}</div></details>
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>Back to bookings</Button>
      </div>
    </div>
  );
}
