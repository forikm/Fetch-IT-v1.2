"use client";

import { useState } from "react";
import { ArrowRight, Ticket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useVisiblePoll } from "@/hooks/use-visible-poll";
import { useCustomerRewards } from "@/hooks/use-customer-rewards";
import { readCustomerBooking } from "@/lib/offline-bookings";
import { readSnapshot } from "@/lib/offline-data";
import { useAppStore, type AppMode } from "@/lib/store";
import { RewardsStore } from "./rewards-store";
import styles from "./rewards.module.css";
import motionStyles from "./customer-shell.module.css";

type BookingCounts = { active: number; completed: number };
type BookingOverview = Record<"RIDE" | "DELIVERY", BookingCounts>;

const OVERVIEW_PATH = "/api/bookings/overview";
const countFormat = new Intl.NumberFormat("en-PH");
const SERVICES = [
  { type: "RIDE", mode: "ride", title: "Rides" },
  { type: "DELIVERY", mode: "delivery", title: "Deliveries" },
] as const;

function formatCount(value?: number) {
  return value === undefined ? "—" : countFormat.format(value);
}

function openBookings(service?: AppMode) {
  const { chooseMode, mode } = useAppStore.getState();
  chooseMode(service ?? mode ?? "delivery");
  window.scrollTo(0, 0);
}

export function CustomerHome() {
  const userId = useAppStore(state => state.user?.id ?? "");
  const [overview, setOverview] = useState(() => readSnapshot<BookingOverview>(userId, OVERVIEW_PATH)?.data ?? null);
  const { rewards, rewardStatus, applyWallet } = useCustomerRewards(userId);

  const connection = useVisiblePoll(userId ? `${userId}:booking-overview` : "", async signal => {
    const result = await readCustomerBooking<BookingOverview>(userId, OVERVIEW_PATH, signal);
    if (!signal.aborted) setOverview(result.data);
    if (result.cached) throw new Error("Using saved booking totals.");
  }, 30000);
  const rideCount = overview?.RIDE?.active;
  const deliveryCount = overview?.DELIVERY?.active;
  const activeTotal = rideCount !== undefined && deliveryCount !== undefined ? rideCount + deliveryCount : undefined;
  const activeService = rideCount && !deliveryCount ? "ride" : deliveryCount && !rideCount ? "delivery" : undefined;
  const totalsStatus = connection.status === "connected" ? null
    : overview ? "Showing saved booking totals."
    : connection.status === "checking" ? "Loading booking totals…"
    : "Booking totals unavailable.";

  return (
    <section aria-labelledby="booking-overview-title">
      <h2 id="booking-overview-title" className="text-2xl font-semibold tracking-tight sm:text-3xl">Booking overview</h2>
      <div className="mt-6 grid items-start gap-8 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section aria-labelledby="active-bookings-title" className="min-w-0 rounded-xl bg-card p-4 sm:p-6">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <h2 id="active-bookings-title" className="text-sm font-medium text-muted-foreground">Active bookings</h2>
              <p className="mt-1 text-4xl font-semibold leading-none tracking-tight tabular-nums" aria-live="polite">{formatCount(activeTotal)}</p>
            </div>
            <Button type="button" className={`${motionStyles.action} h-11 shadow-none`} onClick={() => openBookings(activeService)}>
              View bookings <ArrowRight data-customer-action-arrow aria-hidden="true" className="hidden size-4 min-[360px]:block" />
            </Button>
          </div>
          <table className="mt-6 w-full text-sm">
            <caption className="sr-only">Booking totals by service</caption>
            <thead className="text-muted-foreground">
              <tr>
                <th scope="col" className="pb-2 pr-2 text-left font-medium">Service</th>
                <th scope="col" className="w-20 pb-2 pl-2 text-right font-medium sm:w-28">Active</th>
                <th scope="col" className="w-24 pb-2 pl-2 text-right font-medium sm:w-28">Completed</th>
              </tr>
            </thead>
            <tbody className="divide-y border-t tabular-nums">
              {SERVICES.map(({ type, mode, title }) => (
                <tr key={type} data-service-kind={type}>
                  <th scope="row" className="pr-2 text-left font-medium">
                    <button type="button" aria-label={`View ${title.toLowerCase()}`} onClick={() => openBookings(mode)} className="service-ink inline-flex min-h-11 items-center rounded-sm underline decoration-border underline-offset-4 transition-colors hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{title}</button>
                  </th>
                  <td className="pl-2 text-right font-medium">{formatCount(overview?.[type]?.active)}</td>
                  <td className="pl-2 text-right">{formatCount(overview?.[type]?.completed)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {totalsStatus && <p role="status" className="mt-2 text-sm text-muted-foreground">{totalsStatus}</p>}
        </section>
        <section aria-labelledby="rewards-title" className={`${styles.balance} min-w-0 rounded-2xl p-4 sm:p-6`}>
          <h2 id="rewards-title" className="flex items-center gap-2 text-base font-semibold"><Ticket aria-hidden="true" className="size-5 text-[#d6e7dc]" /> Rewards</h2>
          {rewards?.enabled && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="flex items-baseline gap-1.5" aria-live="polite"><strong className="text-4xl leading-none font-semibold tracking-tight tabular-nums">{formatCount(rewards.points)}</strong> <span className="text-sm text-[#d6e7dc]">{rewards.points === 1 ? "point" : "points"}</span></p>
              <RewardsStore userId={userId} wallet={rewards} onExchange={applyWallet} />
            </div>
          )}
          <p className="mt-3 text-sm text-[#d6e7dc]">Earn 1 point per completed booking paid in cash, across all vehicles.</p>
          {rewardStatus !== "connected" && <p role="status" className="mt-2 text-sm text-[#d6e7dc]">{rewards?.enabled ? "Showing your saved point balance." : rewardStatus === "checking" ? "Loading point balance…" : "Point balance unavailable."}</p>}
        </section>
      </div>
    </section>
  );
}
