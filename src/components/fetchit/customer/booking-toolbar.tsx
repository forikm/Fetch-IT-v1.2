"use client";

import { ArrowRight, Car, History, List, Package, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import styles from "./mobile-booking.module.css";

const bookingServices = [
  { value: "ride", label: "Ride", action: "Book a ride", Icon: Car },
  { value: "delivery", label: "Delivery", action: "Send a package", Icon: Package },
] as const;

export function BookingToolbar({ isRide, tab, onTab, onService, onBook, status, paused, refreshing, refreshDisabled, onRefresh }: {
  isRide: boolean;
  tab: "active" | "history";
  onTab: (tab: "active" | "history") => void;
  onService: (service: "ride" | "delivery") => void;
  onBook: (service: "ride" | "delivery") => void;
  status: string;
  paused: boolean;
  refreshing: boolean;
  refreshDisabled: boolean;
  onRefresh: () => void;
}) {
  return <section aria-label="Booking controls" className="min-w-0 space-y-2 rounded-2xl border bg-card p-3 sm:space-y-3 sm:p-4">
    <div role="group" aria-label="Start a booking" className="grid grid-cols-2 gap-3">
      {bookingServices.map(({ value, label, action, Icon }) => (
        <button key={value} type="button" data-service-kind={value} aria-haspopup="dialog" onClick={() => onBook(value)} className="service-surface service-ink flex min-h-12 min-w-0 items-center gap-2 rounded-xl border px-2.5 py-2 text-left sm:flex-col sm:items-start sm:p-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-transform motion-safe:active:scale-[0.98]">
          <Icon aria-hidden="true" className="size-5 shrink-0" />
          <span aria-hidden="true" className="hidden text-base font-semibold sm:block">{label}</span>
          <span className="flex w-full items-center justify-between gap-1 text-sm font-medium">{action}<ArrowRight aria-hidden="true" className="hidden size-4 shrink-0 sm:block" /></span>
        </button>
      ))}
    </div>
    <div className="flex min-w-0 items-center gap-2">
      <Tabs value={tab} onValueChange={value => onTab(value as "active" | "history")} className="min-w-0 flex-1">
        <TabsList aria-label="Booking status" data-booking-tab={tab} className={`grid h-auto w-full grid-cols-2 ${styles.statusTabs}`}>
          <TabsTrigger value="active" className="min-h-12 min-w-0 gap-1.5"><List className="h-4 w-4" />Active</TabsTrigger>
          <TabsTrigger value="history" className="min-h-12 min-w-0 gap-1.5"><History className="h-4 w-4" />History</TabsTrigger>
        </TabsList>
      </Tabs>
      <Button type="button" variant="ghost" size="icon" className="h-12 w-12 shrink-0" aria-label={refreshing ? "Updating bookings" : "Refresh bookings"} title="Refresh bookings" disabled={refreshDisabled} onClick={onRefresh}><RefreshCw className={`h-5 w-5 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`} /></Button>
    </div>
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
      <p role="status" className={`min-w-0 self-center text-sm leading-relaxed ${paused ? "font-medium text-foreground" : "text-muted-foreground"}`}>{status}</p>
      <select data-service-kind={isRide ? "ride" : "delivery"} aria-label="Filter bookings by service" value={isRide ? "ride" : "delivery"} onChange={event => onService(event.target.value === "ride" ? "ride" : "delivery")} className="service-ink min-h-12 rounded-lg border bg-background px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-ring">
        <option value="ride">Rides</option>
        <option value="delivery">Deliveries</option>
      </select>
    </div>
  </section>;
}
