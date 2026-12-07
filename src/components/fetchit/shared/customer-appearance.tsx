"use client";
import { useEffect, useSyncExternalStore } from "react";
import { useAppStore } from "@/lib/store";

type Theme = "light" | "dark";
export const customerPalettes = [
  { id: "fetch-it", label: "Fetch-It" },
  { id: "ocean", label: "Ocean" },
  { id: "plum", label: "Plum" },
] as const;
type Palette = (typeof customerPalettes)[number]["id"];

const themeKey = "fetchit:appearance";
const paletteKey = "fetchit:appearance-palette";
const darkPreference = "(prefers-color-scheme: dark)";
const temporaryPreferences = new Map<string, string>();

function subscribe(notify: () => void) {
  const preference = window.matchMedia(darkPreference);
  const onStorage = (event: StorageEvent) => {
    if (event.key === themeKey || event.key === paletteKey || event.key === null) notify();
  };
  preference.addEventListener("change", notify);
  window.addEventListener(themeKey, notify);
  window.addEventListener("storage", onStorage);
  return () => {
    preference.removeEventListener("change", notify);
    window.removeEventListener(themeKey, notify);
    window.removeEventListener("storage", onStorage);
  };
}

function readPreference(key: string) {
  try { return temporaryPreferences.get(key) ?? localStorage.getItem(key); }
  catch { return null; }
}

function writePreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    temporaryPreferences.delete(key);
  } catch {
    temporaryPreferences.set(key, value);
  }
  window.dispatchEvent(new Event(themeKey));
}

function readTheme(): Theme {
  const saved = readPreference(themeKey);
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia(darkPreference).matches ? "dark" : "light";
}

function readPalette(): Palette {
  const saved = readPreference(paletteKey);
  return customerPalettes.find(option => option.id === saved)?.id ?? "fetch-it";
}

export function useCustomerAppearance() {
  const theme = useSyncExternalStore(subscribe, readTheme, (): Theme => "light");
  const palette = useSyncExternalStore(subscribe, readPalette, (): Palette => "fetch-it");
  return {
    theme,
    palette,
    setTheme(value: string) {
      if (value === "light" || value === "dark") writePreference(themeKey, value);
    },
    setPalette(value: string) {
      if (customerPalettes.some(option => option.id === value)) writePreference(paletteKey, value);
    },
  };
}

export function CustomerAppearance() {
  const { theme, palette } = useCustomerAppearance();
  const view = useAppStore(s => s.view);
  const signedIn = useAppStore(s => s.user?.role === "CUSTOMER");
  const service = signedIn && view === "ride-dashboard" ? "ride" : signedIn && view === "customer-dashboard" ? "delivery" : undefined;
  const basePalette = signedIn && palette !== "fetch-it" ? palette : undefined;
  useEffect(() => {
    const dark = theme === "dark";
    const root = document.documentElement;
    const keepScheme = root.classList.contains("dark") === dark;
    const changedPalette = root.dataset.customerService !== service || root.dataset.customerPalette !== basePalette;
    // Switch text and surface together when the scheme changes to keep text readable.
    root.toggleAttribute("data-customer-color-transition", keepScheme && (changedPalette || root.hasAttribute("data-customer-color-transition")));
    root.classList.toggle("dark", dark);
    root.style.colorScheme = theme;
    if (service) root.dataset.customerService = service;
    else delete root.dataset.customerService;
    if (basePalette) root.dataset.customerPalette = basePalette;
    else delete root.dataset.customerPalette;
    const landing = document.getElementById("landing-top");
    const themeColor = landing ? getComputedStyle(landing).backgroundColor : getComputedStyle(root).getPropertyValue("--customer-background-target").trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", themeColor);
  }, [theme, basePalette, service, view]);
  return null;
}
