"use client";
import { createBookingNotifications } from "@/lib/booking-notifications";
import { useEffect, useRef, useState } from "react";
import { useToast } from "@/hooks/use-toast";
import { useCustomerData } from "@/hooks/use-customer-data";
import type { BookingStatus } from "@/lib/constants";
import { customerStatusLabel } from "@/lib/customer-booking-ui";
import { cancelledBookingFeedback, type WaitingBooking } from "@/lib/booking-wait";
import { customerResponse } from "@/lib/customer-request";
import { saveSnapshot } from "@/lib/offline-data";
import { CUSTOMER_BOOKING_REFRESH, useVisiblePoll } from "@/hooks/use-visible-poll";
import { isActiveBooking } from "@/lib/booking-status-query";

type Update = Pick<WaitingBooking, "riderReleasedAt" | "paymentStatus" | "paymentMethod" | "cancellationReason"> & { id: string; refCode: string; status: BookingStatus; type: "RIDE" | "DELIVERY"; dropoffLabel?: string; updatedAt?: string };
export function useBookingUpdates<T extends Update>(userId: string, type: string, onUpdate: (bookings: T[]) => void) {
  const { toast } = useToast();
  const callback = useRef(onUpdate);
  const [preferences] = useCustomerData(userId, "notifications", { inApp: true, browser: false }, true);
  const preferenceRef = useRef(preferences);
  const [lastChecked, setLastChecked] = useState<Date | null>(null);
  const [offline, setOffline] = useState(false);
  const cache = useRef<T[] | null>(null);
  const baseline = useRef<Record<string, BookingStatus> | null>(null);
  const startedAt = useRef(new Date().toISOString());
  useEffect(() => { callback.current = onUpdate; preferenceRef.current = preferences; }, [onUpdate, preferences]);
  useEffect(() => {
    // Always establish a fresh session baseline; never replay history on login.
    cache.current = null;
    baseline.current = null;
    startedAt.current = new Date().toISOString();
  }, [userId, type]);
  useEffect(() => {
    if (!userId || !("serviceWorker" in navigator)) return;
    const worker = navigator.serviceWorker;
    const pushed = (event: MessageEvent) => {
      if (event.data?.type === "FETCHIT_PUSH" && event.data.customerId === userId && event.data.category !== "SUPPORT") {
        window.dispatchEvent(new Event(CUSTOMER_BOOKING_REFRESH));
      }
    };
    worker.addEventListener("message", pushed);
    return () => worker.removeEventListener("message", pushed);
  }, [userId]);
  const connection = useVisiblePoll(userId ? `${userId}:${type}` : "", async (signal) => {
      try {
        let bookings: T[];
        if (cache.current === null) {
          const response = await fetch("/api/bookings?filter=active", { cache: "no-store", signal });
          bookings = (await customerResponse<{ bookings: T[] }>(response, "Updates unavailable")).bookings;
        } else {
          const active = cache.current.filter((booking) => isActiveBooking(booking.status));
          const ids = active.map((booking) => booking.id).join(",");
          const response = await fetch(`/api/bookings/status?ids=${encodeURIComponent(ids)}`, { cache: "no-store", signal });
          const data = await customerResponse<{ bookings: (Partial<T> & Update)[] }>(response, "Updates unavailable");
          bookings = await Promise.all(data.bookings.map(async (patch) => {
            const previous = cache.current?.find((booking) => booking.id === patch.id);
            // Full details are needed only when a new booking enters the list.
            if (!previous) {
              const detail = await fetch(`/api/bookings/${encodeURIComponent(patch.id)}`, { cache: "no-store", signal });
              return (await customerResponse<{ booking: T }>(detail, "Booking unavailable")).booking;
            }
            return { ...previous, ...patch };
          }));
        }
        if (signal.aborted) return;
        const updates = createBookingNotifications(bookings, baseline.current, new Date().toISOString(), startedAt.current);
        if (updates.length) {
          window.dispatchEvent(new Event("fetchit:notifications-updated"));
          if (preferenceRef.current.inApp) toast({ priority: "background", title: updates.length > 1 ? "Booking updates" : "Booking update", description: updates.map(item => {
            const booking = bookings.find(value => value.id === item.bookingId);
            const title = booking && cancelledBookingFeedback(booking)?.title;
            const replacement = item.status === "PENDING" && booking?.riderReleasedAt;
            return item.refCode + " · " + (title || (replacement ? (item.type === "RIDE" ? "Driver cancelled" : "Rider cancelled") : customerStatusLabel(item.status, item.type)));
          }).join("; ") });
        }
        baseline.current = { ...baseline.current, ...Object.fromEntries(bookings.map((booking) => [booking.id, booking.status])) };
        cache.current = bookings;
        saveSnapshot(userId, "/api/bookings?filter=active", { bookings: bookings.filter(booking => isActiveBooking(booking.status)), nextCursor: null });
        for (const service of ["RIDE", "DELIVERY"]) saveSnapshot(userId, `/api/bookings?filter=active&type=${service}`, { bookings: bookings.filter(booking => booking.type === service && isActiveBooking(booking.status)), nextCursor: null });
        for (const booking of bookings) saveSnapshot(userId, `/api/bookings/${booking.id}`, { booking });
        callback.current(type === "ALL" ? bookings : bookings.filter((booking) => booking.type === type));
        setLastChecked(new Date()); setOffline(false);
        return bookings.some(booking => isActiveBooking(booking.status)) ? undefined : 30000;
      } catch (error) { if (!signal.aborted) setOffline(true); throw error; }
  }, undefined, true, CUSTOMER_BOOKING_REFRESH);
  return { lastChecked, offline: offline || connection.status === "reconnecting" || connection.status === "offline" };
}
