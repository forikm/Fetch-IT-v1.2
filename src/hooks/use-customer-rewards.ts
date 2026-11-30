"use client";

import { useRef, useState } from "react";
import { useVisiblePoll } from "./use-visible-poll";
import { readCustomerBooking } from "@/lib/offline-bookings";
import { readSnapshot, saveSnapshot } from "@/lib/offline-data";
import type { RewardsView } from "@/lib/reward-policy";

const PATH = "/api/bookings/rewards?v=2";

export function useCustomerRewards(userId: string, active = true) {
  const [snapshot, setSnapshot] = useState(() => readSnapshot<RewardsView>(userId, PATH)?.data ?? null);
  const [refresh, setRefresh] = useState(0);
  const latestExchange = useRef<RewardsView | null>(null);
  const connection = useVisiblePoll(userId && active ? `${userId}:rewards:${refresh}` : "", async signal => {
    const previousExchange = latestExchange.current;
    const result = await readCustomerBooking<RewardsView>(userId, PATH, signal);
    if (previousExchange !== latestExchange.current && latestExchange.current) {
      saveSnapshot(userId, PATH, latestExchange.current);
    } else if (!signal.aborted) setSnapshot(result.data);
    if (result.cached) throw new Error("Showing saved rewards.");
  }, 30000);
  return {
    rewards: snapshot, rewardStatus: connection.status, refreshRewards: () => setRefresh(previous => previous + 1),
    applyWallet(wallet: RewardsView) {
      latestExchange.current = wallet;
      saveSnapshot(userId, PATH, wallet);
      setSnapshot(wallet);
    },
  };
}
