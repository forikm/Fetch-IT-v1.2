"use client";
import { useRef, useState, type MouseEvent } from "react";
import { Bell, Bookmark, ChevronRight, HelpCircle, LogOut, Moon, Palette, Sun, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useCustomerOverlayHistory } from "@/hooks/use-customer-overlay-history";
import { useAppStore } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { CustomerAppShell } from "../shared/customer-app-shell";
import { ProfileSettings } from "../shared/profile-settings";
import { NotificationSettings } from "../shared/notification-settings";
import { InstallPwaButton } from "../shared/install-pwa-button";
import { customerPalettes, useCustomerAppearance } from "../shared/customer-appearance";
import motionStyles from "./customer-shell.module.css";

const panels = {
  edit: { title: "Edit profile", description: "Change your name or phone number." },
  appearance: { title: "Appearance", description: "Set the display mode and color theme." },
  notifications: { title: "Notifications", description: "Choose how to receive booking and support updates." },
} as const;
type Panel = keyof typeof panels;

const rowClass = motionStyles.action + " flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";
const choiceClass = "flex min-h-12 min-w-0 items-center justify-center gap-1.5 rounded-lg px-1.5 text-center text-sm font-medium peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring";

function ProfileRowLabel({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value?: string }) {
  return <>
    <Icon aria-hidden="true" className="size-5 shrink-0" />
    <span className="min-w-0 flex-1 font-medium">{label}</span>
    {value && <span className="shrink-0 text-sm text-muted-foreground">{value}</span>}
    <ChevronRight data-customer-action-arrow aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
  </>;
}

export function CustomerProfile() {
  const user = useAppStore(s => s.user);
  const [panel, setPanel] = useState<Panel>("edit");
  const [open, setOpen] = useState(false);
  useCustomerOverlayHistory(open, () => setOpen(false));
  const panelTitle = useRef<HTMLHeadingElement>(null);
  const panelTrigger = useRef<HTMLButtonElement>(null);
  const { theme, palette, setTheme, setPalette } = useCustomerAppearance();
  const paletteName = customerPalettes.find(option => option.id === palette)?.label ?? "Fetch-It";
  const modeName = theme === "dark" ? "Dark" : "Light";

  function openPanel(panel: Panel, event: MouseEvent<HTMLButtonElement>) {
    panelTrigger.current = event.currentTarget;
    setPanel(panel);
    setOpen(true);
  }

  return <CustomerAppShell selected="profile" title="Profile">
    <div className="mx-auto max-w-lg space-y-4">
      <section aria-label="Your account" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border bg-card p-4">
        <div className="min-w-0 flex-1 basis-36">
          <h2 className="break-words text-xl font-semibold">{user?.name}</h2>
          <p className="mt-0.5 break-words text-sm text-muted-foreground [overflow-wrap:anywhere]">{user?.email}</p>
        </div>
        <Button type="button" variant="ghost" className="min-h-12 min-w-12 shrink-0 px-3" aria-label="Edit profile" onClick={event => openPanel("edit", event)}>Edit</Button>
      </section>

      <section aria-label="Preferences" className="divide-y rounded-2xl border bg-card [&>:first-child]:rounded-t-2xl [&>:last-child]:rounded-b-2xl">
        <button type="button" className={rowClass} onClick={() => useAppStore.getState().openSavedPlaces()}>
          <ProfileRowLabel icon={Bookmark} label="Saved places" />
        </button>
        <button type="button" className={rowClass} aria-haspopup="dialog" onClick={event => openPanel("appearance", event)}>
          <ProfileRowLabel icon={Palette} label="Appearance" value={modeName + " · " + paletteName} />
        </button>
        <button type="button" className={rowClass} aria-haspopup="dialog" onClick={event => openPanel("notifications", event)}>
          <ProfileRowLabel icon={Bell} label="Notifications" />
        </button>
      </section>

      <InstallPwaButton />

      <section aria-label="Account actions" className="divide-y rounded-2xl border bg-card">
        <Link href="/help" className={rowClass + " rounded-t-2xl"}>
          <ProfileRowLabel icon={HelpCircle} label="Help & Support" />
        </Link>
        <button type="button" className={rowClass + " rounded-b-2xl font-medium text-destructive"} onClick={() => void useAppStore.getState().logout()}>
          <LogOut aria-hidden="true" className="size-5 shrink-0" />Log out
        </button>
      </section>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="rounded-2xl sm:max-w-md"
          onOpenAutoFocus={event => { event.preventDefault(); panelTitle.current?.focus(); }}
          onCloseAutoFocus={event => {
            if (!panelTrigger.current?.isConnected) return;
            event.preventDefault();
            panelTrigger.current.focus();
          }}
        >
          <DialogHeader className="min-h-9 justify-center text-left">
            <DialogTitle ref={panelTitle} tabIndex={-1} className="focus:outline-none">{panels[panel].title}</DialogTitle>
            <DialogDescription className="sr-only">{panels[panel].description}</DialogDescription>
          </DialogHeader>
          {panel === "edit" && <ProfileSettings />}
          {panel === "appearance" && <div className="space-y-5">
            <fieldset className="min-w-0">
              <legend className="mb-2 text-sm font-medium">Mode</legend>
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
                {[{ id: "light", label: "Light", Icon: Sun }, { id: "dark", label: "Dark", Icon: Moon }].map(({ id, label, Icon }) =>
                  <label key={id} className="relative min-w-0 cursor-pointer">
                    <input className="peer sr-only" type="radio" name="customer-theme" value={id} checked={theme === id} onChange={() => setTheme(id)} />
                    <span className={choiceClass}><Icon aria-hidden="true" className="size-4 shrink-0" />{label}</span>
                  </label>
                )}
              </div>
            </fieldset>
            <fieldset className="min-w-0">
              <legend className="mb-2 text-sm font-medium">Color theme</legend>
              <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1">
                {customerPalettes.map(({ id, label }) =>
                  <label key={id} className="relative min-w-0 cursor-pointer">
                    <input className="peer sr-only" type="radio" name="customer-palette" value={id} checked={palette === id} onChange={() => setPalette(id)} />
                    <span className={choiceClass}>{label}</span>
                  </label>
                )}
              </div>
            </fieldset>
          </div>}
          {panel === "notifications" && <NotificationSettings />}
        </DialogContent>
      </Dialog>
    </div>
  </CustomerAppShell>;
}
