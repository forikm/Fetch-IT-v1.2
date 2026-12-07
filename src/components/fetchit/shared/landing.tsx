"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, Car, Clock, Headset, MapPin, Navigation, Package, Play, ShieldCheck } from "lucide-react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { FetchItLogo } from "./logo";
import { useAppStore, type AppMode } from "@/lib/store";
import { cn } from "@/lib/utils";
import Link from "next/link";
import { SupportContact } from "./support-contact";
import { LandingHero } from "./landing-hero";
import styles from "./landing-page.module.css";

const FEATURES = [
  { icon: MapPin, title: "Track your booking", desc: "See route maps and status updates." },
  { icon: Clock, title: "Schedule a pickup", desc: "Book now or choose a later time." },
  { icon: ShieldCheck, title: "Pickup and delivery checks", desc: "Ride pickup codes and proof of delivery." },
];

export function LandingView({ mode, onModeChange }: { mode: AppMode; onModeChange: (mode: AppMode) => void }) {
  const riderAppUrl = process.env.NEXT_PUBLIC_RIDER_APP_URL || "https://fetch-it-rider.vercel.app/";
  const demoEnabled = process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_ENABLE_DEMO_SEED === "true";
  const setView = useAppStore((s) => s.setView);
  const user = useAppStore((s) => s.user);
  const beginService = useAppStore((s) => s.beginService);
  const startBooking = useAppStore((s) => s.startBooking);
  const signIn = () => user ? setView("mode-select") : beginService(null, "login");

  function book(service: AppMode) {
    onModeChange(service);
    if (user) startBooking(service);
    else beginService(service, "login");
  }
  const bookingArt = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = location.hash.slice(1);
    if (!id) return;
    const frame = requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const artwork = bookingArt.current;
    if (!artwork || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting || entry.intersectionRatio < 0.35) return;
      artwork.dataset.routePlayed = "true";
      observer.disconnect();
    }, { threshold: 0.35 });
    observer.observe(artwork);
    return () => observer.disconnect();
  }, []);
  const setPendingRole = useAppStore((s) => s.setPendingRole);
  const [seeded, setSeeded] = useState(false);

  useEffect(() => {
    if (!demoEnabled || user) return;
    fetch("/api/auth/seed", { method: "POST" }).then((res) => setSeeded(res.ok)).catch(() => setSeeded(false));
  }, [demoEnabled, user]);

  async function tryDemo() {
    setPendingRole("CUSTOMER");
    const res = await fetch("/api/auth/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "customer@fetchit.app", password: "demo1234", role: "CUSTOMER" }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      alert(err.error || "Demo login failed. Please try signing up first.");
      return;
    }
    const data = await res.json();
    useAppStore.getState().setUser(data.user);
  }

  return (
    <div id="landing-top" tabIndex={-1} className={cn(styles.page, "min-h-screen overflow-x-clip bg-background")}>
      <main>
        <LandingHero
          signedIn={!!user}
          riderAppUrl={riderAppUrl}
          mode={mode}
          onModeChange={onModeChange}
          onBook={book}
          onSignIn={signIn}
          onSignUp={(service) => beginService(service, "signup")}
          onSetupPlaces={() => user ? useAppStore.getState().openSavedPlaces() : beginService(null, "signup")}
        />
        <div className="border-y border-foreground/5 bg-card/50">
          <div className="mx-auto grid max-w-7xl grid-cols-2 gap-5 px-4 py-6 text-xs font-medium text-muted-foreground sm:grid-cols-4 sm:px-6 sm:text-sm lg:px-8">
            {[{ icon: Package, text: "Deliveries" }, { icon: Car, text: "Rides" }, { icon: Navigation, text: "Tracking" }, { icon: ShieldCheck, text: "Delivery confirmation" }].map(({ icon: Icon, text: label }) => <div key={label} className="flex items-center justify-center gap-2"><Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />{label}</div>)}
          </div>
        </div>
        <section id="services" tabIndex={-1} className="mx-auto max-w-7xl scroll-mt-24 px-4 py-16 sm:px-6 sm:py-24 lg:px-8">
          <h2 className="section-title mb-9">Our services</h2>
          <div className="grid gap-5 md:grid-cols-2"><ServiceCard kind="delivery" onStart={() => book("delivery")} /><ServiceCard kind="ride" onStart={() => book("ride")} /></div>
          {demoEnabled && seeded && <div className="mt-6 text-center"><Button variant="ghost" size="sm" onClick={tryDemo}><Play className="h-3.5 w-3.5" />Try demo</Button></div>}
        </section>
        <section id="about-us" tabIndex={-1} className="scroll-mt-24 bg-card">
          <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24 lg:px-8">
            <h2 className="section-title mb-12">Booking features</h2>
            <div className="grid gap-8 md:grid-cols-3 md:gap-12">{FEATURES.map(({ icon: Icon, title, desc }, i) => <div key={title} className="border-t border-border pt-6"><div className="mb-6 flex items-center justify-between"><Icon className="h-6 w-6 text-primary" /><span className="font-mono text-xs text-muted-foreground">0{i + 1}</span></div><h3 className="text-xl font-semibold tracking-tight">{title}</h3><p className="mt-3 text-sm leading-7 text-muted-foreground">{desc}</p></div>)}</div>
          </div>
        </section>
        <section id="how-it-works" tabIndex={-1} className="mx-auto max-w-7xl scroll-mt-24 px-4 py-16 sm:px-6 sm:py-24 lg:px-8">
          <div className="grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20">
            <h2 className="section-title">How it works</h2>
            <div>{[{ title: "Sign in", text: "Choose Delivery or Ride." }, { title: "Set your route", text: "Choose pickup, drop-off and vehicle. Review your fare." }, { title: "Confirm your booking", text: "Track progress after a rider accepts." }].map((step, i) => <div key={step.title} className="flex gap-5 border-b border-border py-6 first:pt-0 last:border-0"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-foreground text-sm text-background">0{i + 1}</span><div><h3 className="text-lg font-semibold tracking-tight">{step.title}</h3><p className="mt-2 text-sm leading-relaxed text-muted-foreground">{step.text}</p></div></div>)}</div>
          </div>
        </section>
        <section aria-labelledby="landing-booking-heading" className={styles.bookingSection}>
          <div className={styles.bookingPanel}>
            <div className={styles.bookingCopy}>
              <h2 id="landing-booking-heading">Ready to book?</h2>
              <Button size="lg" onClick={signIn} className={styles.bookingButton}>
                {user ? "Dashboard" : "Sign in"} <ArrowRight aria-hidden="true" />
              </Button>
            </div>
            <div ref={bookingArt} className={styles.bookingArt} aria-hidden="true">
              <span className={styles.routeTrail} />
              <svg className={styles.bookingPulse} viewBox="0 0 1000 300" preserveAspectRatio="none" focusable="false">
                <path className={styles.routeWide} d="M120 99H710Q820 99 820 154V246" pathLength="100" vectorEffect="non-scaling-stroke" />
                <path className={styles.routeCompact} d="M120 81H750Q820 81 820 143V189" pathLength="100" vectorEffect="non-scaling-stroke" />
              </svg>
              <span className={styles.routeStart} />
              <span className={styles.routeEnd}><MapPin /></span>
              <Image className={styles.bookingMascot} src="/images/fetch-it-mascot.png" alt="" width={1254} height={1254} sizes="(max-width: 620px) 108px, 166px" />
            </div>
          </div>
        </section>
        <section id="contact-us" tabIndex={-1} aria-labelledby="landing-support-heading" className={styles.supportSection}>
          <div className={styles.supportPanel}>
            <div className={styles.supportRow}>
              <span className={styles.supportIcon}><Headset aria-hidden="true" /></span>
              <div className={styles.supportCopy}>
                <h2 id="landing-support-heading">Help and support</h2>
                <p>Get help with a booking or your account.</p>
              </div>
              <Button asChild variant="outline" className={styles.supportButton}>
                <Link href="/help">Get help <ArrowRight aria-hidden="true" /></Link>
              </Button>
            </div>
            <SupportContact />
          </div>
        </section>
      </main>
      <footer className="border-t border-border"><div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-8 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8"><a href="#landing-top" className={styles.footerLink} aria-label="Fetch-It home"><FetchItLogo size={32} /></a><p className="text-xs text-muted-foreground">© {new Date().getFullYear()} Fetch-It. All rights reserved.</p></div></footer>
    </div>
  );
}

function ServiceCard({ kind, onStart }: { kind: "delivery" | "ride"; onStart: () => void }) {
  const delivery = kind === "delivery";
  const Icon = delivery ? Package : Car;
  return (
    <div className={cn("relative overflow-hidden rounded-[1.75rem] p-6 sm:p-9", delivery ? "bg-[#f5e8d9] text-[#48341f]" : "bg-[#e0ebe3] text-[#163c34]")}>
      <div className="flex items-start justify-between gap-4"><span className="rounded-full border border-current/15 px-3 py-1 text-xs font-medium">{delivery ? "Delivery" : "Ride"}</span><Icon className="h-10 w-10 stroke-[1.3] sm:h-14 sm:w-14" /></div>
      <h3 className="mt-10 text-3xl font-semibold tracking-tight">{delivery ? "Send a package" : "Book a ride"}</h3>
      <p className="mt-4 max-w-sm text-sm leading-7">{delivery ? "Choose a vehicle and pickup time." : "Choose a vehicle and review your fare."}</p>
      <div className="mt-6 flex flex-wrap gap-2 text-xs">{["Motorcycle", "Tricycle", "Car"].map((item) => <span key={item} className="rounded-full bg-white/40 px-3 py-1.5">{item}</span>)}</div>
      <button type="button" onClick={onStart} className={cn(styles.serviceAction, "mt-9 inline-flex items-center gap-3 rounded-md text-sm font-semibold")}>{delivery ? "Book a delivery" : "Book a ride"}<span className="grid h-9 w-9 place-items-center rounded-full bg-white/60"><ArrowRight className="h-4 w-4" /></span></button>
    </div>
  );
}
