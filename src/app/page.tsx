"use client";

import { useCustomerViewHistory } from "@/hooks/use-customer-view-history";
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useAppStore, type AppMode } from "@/lib/store";
import { LandingView } from "@/components/fetchit/shared/landing";
import { FetchItLoadingScreen } from "@/components/fetchit/shared/loading";
import { setPushAccount } from "@/lib/customer-push";
import { CustomerAppShell } from "@/components/fetchit/shared/customer-app-shell";
import { CustomerViewLoading } from "@/components/fetchit/shared/customer-view-loading";

// Load authentication, maps and booking tools only when their view is opened.
const AuthView = dynamic(() => import("@/components/fetchit/shared/auth-view").then(module => module.AuthView), { loading: FetchItLoadingScreen });
const CustomerProfile = dynamic(() => import("@/components/fetchit/customer/customer-profile").then(module => module.CustomerProfile), { loading: CustomerViewLoading });
const ModeSelect = dynamic(() => import("@/components/fetchit/customer/mode-select").then(module => module.ModeSelect), { loading: CustomerViewLoading });
const CustomerDashboard = dynamic(() => import("@/components/fetchit/customer/customer-dashboard").then(module => module.CustomerDashboard), { loading: CustomerViewLoading });
const SignupPlaces = dynamic(() => import("@/components/fetchit/shared/signup-places").then(module => module.SignupPlaces), { loading: FetchItLoadingScreen });

export default function Home() {
  const { view, user, bootstrapped, bootstrap, openBookingSummary } = useAppStore();
  const [landingMode, setLandingMode] = useState<AppMode>(() => useAppStore.getState().pendingMode ?? "delivery");

  useCustomerViewHistory(bootstrapped);

  useEffect(() => {
    if (!bootstrapped) void bootstrap();
  }, [bootstrap, bootstrapped]);

  useEffect(() => {
    if (bootstrapped) void setPushAccount(user?.role === "CUSTOMER" ? user.id : null).catch(() => {});
  }, [bootstrapped, user?.id, user?.role]);

  useEffect(() => {
    if (bootstrapped && !user && new URLSearchParams(window.location.search).get("recover") === "1") useAppStore.getState().setView("login");
  }, [bootstrapped, user]);

  useEffect(() => {
    if (!bootstrapped || user?.role !== "CUSTOMER") return;
    const query = new URLSearchParams(window.location.search);
    const id = query.get("booking") ?? query.get("paymentBooking") ?? query.get("demoBooking");
    const type = query.get("type");
    if (!id || !/^[a-zA-Z0-9_-]{1,100}$/.test(id) || (type !== "RIDE" && type !== "DELIVERY")) return;
    // The summary API checks ownership; query parameters never verify payment.
    openBookingSummary(id, type === "RIDE" ? "ride" : "delivery");
    const notice = query.get("notice");
    if (notice && /^[a-zA-Z0-9_-]{1,100}$/.test(notice)) void fetch("/api/notifications", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [notice] }) }).catch(() => {});
    window.history.replaceState(window.history.state, "", "/");
  }, [bootstrapped, user?.role, openBookingSummary]);

  useEffect(() => {
    if (!bootstrapped || user?.role !== "CUSTOMER" || view === "onboarding") return;
    const query = new URLSearchParams(window.location.search);
    const source = query.get("source");
    const action = query.get("action") ?? (source === "pwa-shortcut-track" ? "track" : source === "pwa-shortcut-book" ? "book" : null);
    if (action !== "book" && action !== "track") return;
    const state = useAppStore.getState();
    const mode = query.get("service") === "ride" ? "ride" : query.get("service") === "delivery" ? "delivery" : state.mode ?? "delivery";
    if (action === "book") state.startBooking(mode); else { state.setBookingsTab("active"); state.chooseMode(mode); }
    query.delete("action"); query.delete("service"); if (source?.startsWith("pwa-shortcut-")) query.delete("source");
    window.history.replaceState(window.history.state, "", "/" + (query.size ? "?" + query.toString() : ""));
  }, [bootstrapped, user?.role, view]);

  if (!bootstrapped) {
    return <FetchItLoadingScreen />;
  }

  if (view === "landing") return <LandingView mode={landingMode} onModeChange={setLandingMode} />;
  if (view === "login") return <AuthView initialMode="login" />;
  if (view === "signup") return <AuthView initialMode="signup" />;
  if (view === "onboarding" && user?.role === "CUSTOMER") return <SignupPlaces key={user.id} />;
  if (user?.role === "CUSTOMER" && ["customer-profile", "mode-select", "customer-dashboard", "ride-dashboard"].includes(view)) {
    const selected = view === "customer-profile" ? "profile" : view === "mode-select" ? "home" : "bookings";
    return <CustomerAppShell selected={selected} title={selected === "profile" ? "Profile" : selected === "home" ? "Home" : "Bookings"}>
      {view === "customer-profile" ? <CustomerProfile /> : view === "mode-select" ? <ModeSelect /> : <CustomerDashboard key={view} bookingType={view === "ride-dashboard" ? "RIDE" : "DELIVERY"} />}
    </CustomerAppShell>;
  }
  return <LandingView mode={landingMode} onModeChange={setLandingMode} />;
}
