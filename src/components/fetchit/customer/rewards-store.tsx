"use client";

import { useRef, useState, type ComponentProps, type ComponentType } from "react";
import { ArrowUpRight, MapPin, Ticket, Tickets, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCustomerData } from "@/hooks/use-customer-data";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { customerResponse } from "@/lib/customer-request";
import { REWARD_RULES, REWARD_SKUS, REWARD_STORE, type RewardsView, type RewardSku } from "@/lib/reward-policy";
import { CarIcon } from "../shared/car-icon";
import { MotorcycleIcon } from "../shared/motorcycle-icon";
import { TricycleIcon } from "../shared/tricycle-icon";
import styles from "./rewards.module.css";

const FREE_RIDE = "STANDARD_RIDE";
const DISCOUNTS = REWARD_SKUS.filter(sku => sku !== FREE_RIDE);
type RewardIconProps = Pick<ComponentProps<"svg">, "aria-hidden" | "className">;
const REWARD_ICONS = {
  MOTORCYCLE_DISCOUNT: MotorcycleIcon,
  TRICYCLE_DISCOUNT: TricycleIcon,
  CAR_DISCOUNT: CarIcon,
  STANDARD_RIDE: Ticket,
} satisfies Record<RewardSku, ComponentType<RewardIconProps>>;
const pointFormat = new Intl.NumberFormat("en-PH");

export function RewardsStore({ userId, wallet, onExchange }: { userId: string; wallet: RewardsView; onExchange: (wallet: RewardsView) => void }) {
  const online = useOnlineStatus();
  const [pendingKeys, setPendingKeys] = useCustomerData<Partial<Record<RewardSku, string>>>(userId, "reward-exchange-requests", {}, true);
  const [workingOn, setWorkingOn] = useState<RewardSku | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const pending = useRef(false);

  function clearKey(sku: RewardSku) {
    setPendingKeys(previous => {
      const next = { ...previous };
      delete next[sku];
      return next;
    });
  }

  async function exchange(sku: RewardSku) {
    if (!online || pending.current) return;
    const key = pendingKeys[sku] ?? crypto.randomUUID();
    pending.current = true;
    setWorkingOn(sku);
    setNotice("");
    setError("");
    setPendingKeys(previous => ({ ...previous, [sku]: key }));
    try {
      const response = await fetch("/api/bookings/rewards", {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify({ sku }),
      });
      if (response.status >= 400 && response.status < 500 && response.status !== 429) clearKey(sku);
      const updated = await customerResponse<RewardsView>(response, "Couldn’t verify this exchange. Retry to check its status.");
      onExchange(updated);
      clearKey(sku);
      setNotice(`${REWARD_STORE[sku].title} added to My Rewards.`);
    } catch (failure) {
      setError(failure instanceof Error && failure.message !== "Failed to fetch" ? failure.message : "The connection was interrupted. Retry this exchange to check its status.");
    } finally {
      pending.current = false;
      setWorkingOn(null);
    }
  }

  function exchangeButton(sku: RewardSku, className?: string) {
    const { title, points } = REWARD_STORE[sku];
    return (
      <Button
        size="sm"
        variant={sku === FREE_RIDE ? "default" : "outline"}
        type="button"
        className={className}
        aria-label={`Exchange ${points} points for ${title}`}
        disabled={workingOn !== null || !online || (wallet.points < points && !pendingKeys[sku])}
        onClick={() => void exchange(sku)}
      >
        {workingOn === sku ? "Exchanging…" : pendingKeys[sku] ? "Retry exchange" : sku === FREE_RIDE ? `Exchange ${points} points` : `Exchange · ${points} pts`}
      </Button>
    );
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" className="h-11 bg-[#fffdf6] text-[#183b33] shadow-none hover:bg-[#e4eee7]">
          Rewards Store <ArrowUpRight aria-hidden="true" />
        </Button>
      </DialogTrigger>
      <DialogContent showCloseButton={false} className={`${styles.sheet} max-h-[calc(100dvh-1rem)] content-start gap-0 rounded-3xl border-0 p-0 max-sm:inset-x-0 max-sm:top-auto max-sm:bottom-0 max-sm:h-[min(40rem,calc(100dvh-1rem))] max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none sm:max-w-[32rem] sm:p-0`}>
        <DialogHeader className={`${styles.balance} gap-2 px-5 pt-5 pb-4 text-left sm:px-6`}>
          <DialogTitle className="pr-12 text-lg font-semibold tracking-tight">Rewards Store</DialogTitle>
          <DialogDescription className="sr-only">Exchange points for vouchers to use at checkout.</DialogDescription>
          <p className="flex items-baseline gap-2" aria-live="polite">
            <strong className="text-[2.625rem] leading-none font-semibold tracking-tight tabular-nums">{pointFormat.format(wallet.points)}</strong>
            <span className="text-sm text-[#d6e7dc]">{wallet.points === 1 ? "point" : "points"} available</span>
          </p>
          <MapPin aria-hidden="true" className="pointer-events-none absolute right-16 bottom-3 size-9 rotate-12 text-[#95b4a6]" strokeWidth={1.25} />
          <DialogClose asChild>
            <button type="button" aria-label="Close" className="absolute top-3 right-3 grid size-11 place-items-center rounded-full bg-white/10 transition-colors hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2">
              <X aria-hidden="true" className="size-5" />
            </button>
          </DialogClose>
        </DialogHeader>
        <div className="px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-5">
          {!online && <p role="status" className="mb-3 text-sm text-muted-foreground">Reconnect to exchange points.</p>}
          <Tabs defaultValue="exchange" className="gap-4">
            <TabsList aria-label="Rewards Store sections" className="grid h-12 w-full grid-cols-2 rounded-xl p-1">
              <TabsTrigger value="exchange" className="rounded-lg data-[state=active]:shadow-none"><Ticket aria-hidden="true" /> Exchange</TabsTrigger>
              <TabsTrigger value="wallet" className="rounded-lg data-[state=active]:shadow-none"><Tickets aria-hidden="true" /> My Rewards ({wallet.vouchers.length})</TabsTrigger>
            </TabsList>
            <TabsContent value="exchange">
              <article className={`${styles.ticket} overflow-hidden rounded-2xl`} aria-labelledby="free-ride-reward">
                <div className="flex items-center justify-between gap-3 px-4 py-3">
                  <div>
                    <h3 id="free-ride-reward" className="text-xl leading-tight font-semibold tracking-tight">{REWARD_STORE[FREE_RIDE].title}</h3>
                    <p className="mt-1 text-sm">Motorcycle, Tricycle or Car</p>
                  </div>
                  <Ticket aria-hidden="true" className="mr-1 size-12 shrink-0 -rotate-12 text-[var(--ticket-accent)]" strokeWidth={1.25} />
                </div>
                <div className={`${styles.ticketStub} px-4 pt-3 pb-4`}>
                  <p className="text-xs leading-snug tabular-nums">Fare limits · ₱{REWARD_RULES.MOTORCYCLE.standardFare} Motorcycle · ₱{REWARD_RULES.TRICYCLE.standardFare} Tricycle · ₱{REWARD_RULES.SEDAN.standardFare} Car</p>
                  {exchangeButton(FREE_RIDE, "mt-3 h-11 w-full")}
                </div>
              </article>
              <h3 className="mt-5 mb-1 text-sm font-semibold">Vehicle discounts</h3>
              <ul className="divide-y">
                {DISCOUNTS.map(sku => {
                  const Icon = REWARD_ICONS[sku];
                  return (
                    <li className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 py-2" key={sku}>
                      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-muted"><Icon aria-hidden="true" className="size-5" /></span>
                        <div>
                          <h4 className="text-sm leading-tight font-semibold">{REWARD_STORE[sku].title}</h4>
                          <p className="mt-1 text-xs leading-tight text-muted-foreground">Ride or delivery</p>
                        </div>
                      </div>
                      {exchangeButton(sku, "min-h-11 px-2.5 text-xs tabular-nums sm:px-3")}
                    </li>
                  );
                })}
              </ul>
            </TabsContent>
            <TabsContent value="wallet">
              {wallet.vouchers.length === 0 ? (
                <div className="rounded-2xl bg-muted px-4 py-8 text-center">
                  <Tickets aria-hidden="true" className="mx-auto mb-3 size-7 text-muted-foreground" strokeWidth={1.5} />
                  <p className="font-semibold">No vouchers yet</p>
                  <p className="mt-1 text-sm text-muted-foreground">Vouchers you exchange for will appear here.</p>
                </div>
              ) : (
                <ul className="divide-y">
                  {REWARD_SKUS.map(sku => {
                    const count = wallet.vouchers.filter(voucher => voucher.sku === sku).length;
                    const Icon = REWARD_ICONS[sku];
                    return count > 0 && (
                      <li key={sku} className="flex items-center gap-3 py-2 text-sm">
                        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-muted"><Icon aria-hidden="true" className="size-5" /></span>
                        <span className="flex-1 font-semibold">{REWARD_STORE[sku].title}</span>
                        <span className="shrink-0 text-muted-foreground tabular-nums">{count} available</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </TabsContent>
          </Tabs>
          {notice && <p role="status" className="mt-3 rounded-lg bg-muted p-3 text-sm">{notice}</p>}
          {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
