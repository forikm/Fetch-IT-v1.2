"use client";
import type { ReactNode } from "react";
import { createContext, useContext, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { useAppStore } from "@/lib/store";
import { FetchItLogo } from "./logo";
import { CustomerBottomNav } from "./customer-bottom-nav";
import { NotificationInbox } from "./notification-inbox";
import { ProfileMenu } from "./profile-menu";
import styles from "../customer/customer-shell.module.css";

const InsideCustomerShell = createContext(false);
const tabOrder = { home: 0, bookings: 1, profile: 2 } as const;
type CustomerTab = keyof typeof tabOrder;

export function CustomerAppShell({ selected, title, children, action, backTo }: {
  selected: CustomerTab; title: string; children: ReactNode; action?: ReactNode; backTo?: "home" | "profile";
}) {
  const nested = useContext(InsideCustomerShell);
  const router = useRouter();
  const pathname = usePathname();
  const chooseMode = useAppStore(s => s.chooseMode);
  const setView = useAppStore(s => s.setView);
  const mode = useAppStore(s => s.mode);
  const user = useAppStore(s => s.user);
  const [slide, setSlide] = useState<{ tab: CustomerTab; direction?: "forward" | "back" }>({ tab: selected });
  if (slide.tab !== selected) {
    setSlide({ tab: selected, direction: tabOrder[selected] > tabOrder[slide.tab] ? "forward" : "back" });
  }
  const navigate = (destination: CustomerTab) => {
    if (destination === "home") setView("mode-select");
    else if (destination === "profile") setView("customer-profile");
    else chooseMode(mode ?? "delivery");
    if (pathname !== "/") router.push("/");
  };
  useEffect(() => { if (!nested) window.scrollTo({ top: 0, behavior: "instant" }); }, [nested, title]);
  if (nested) return <>{action}{children}</>;
  return <InsideCustomerShell.Provider value={true}><div data-customer-workspace className={`${styles.shell} min-h-dvh min-w-0 overflow-x-clip bg-background pb-[calc(5rem+env(safe-area-inset-bottom))] sm:pb-8`}>
    <header data-customer-header className="sticky z-30 border-b bg-background/95 pt-[var(--app-safe-top)] backdrop-blur">
      <div className="mx-auto flex min-h-16 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2">{backTo && <button type="button" aria-label={`Back to ${backTo}`} className="grid min-h-12 min-w-12 place-items-center rounded-xl hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring" onClick={() => navigate(backTo)}><ArrowLeft className="h-5 w-5" /></button>}<button type="button" aria-label="Fetch-It home" className="flex min-h-12 shrink-0 items-center rounded-lg focus-visible:outline-2 focus-visible:outline-ring" onClick={() => navigate("home")}><FetchItLogo size={28} className="[&_span]:text-lg" /></button><span aria-hidden="true" className="h-5 border-l" /><h1 className="truncate text-lg font-semibold">{title}</h1></div>
        <div className="flex shrink-0 items-center gap-2">
          <nav aria-label="Customer navigation" className="hidden w-64 shrink-0 grid-cols-3 gap-1 sm:grid">
            {(["home", "bookings", "profile"] as const).map(item => (
              <button key={item} type="button" aria-current={selected === item ? "page" : undefined} className="min-h-12 min-w-0 rounded-xl px-2 text-sm font-medium whitespace-nowrap capitalize aria-[current=page]:bg-primary/10 aria-[current=page]:text-primary focus-visible:outline-2 focus-visible:outline-ring motion-safe:transition-colors" onClick={() => navigate(item)}>
                {item}
              </button>
            ))}
          </nav>
          <NotificationInbox onBooking={(id, type) => { useAppStore.getState().openBookingSummary(id, type === "RIDE" ? "ride" : "delivery"); if (pathname !== "/") router.push("/"); }} />
          <ProfileMenu name={user?.name} onSettings={() => navigate("profile")} onLogout={() => void useAppStore.getState().logout()} />
        </div>
      </div>
    </header>
    <div key={selected} className={styles.page} data-slide={slide.direction}>
      <main className="mx-auto w-full min-w-0 max-w-5xl space-y-6 px-4 py-6 sm:px-6">{action}{children}</main>
    </div>
    <CustomerBottomNav selected={selected} onHome={() => navigate("home")} onBookings={() => navigate("bookings")} onProfile={() => navigate("profile")} />
  </div></InsideCustomerShell.Provider>;
}
