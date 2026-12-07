"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, Bike, ChevronDown, MessageCircle, Package, Trash2 } from "lucide-react";
import { useVisiblePoll } from "@/hooks/use-visible-poll";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { SlowRequestFeedback } from './slow-request-feedback';
import { customerResponse } from "@/lib/customer-request";
import { useAppStore } from "@/lib/store";
import { useCustomerData } from "@/hooks/use-customer-data";
import type { BookingNotification } from "@/lib/booking-notifications";
import { combineInbox, NOTIFICATION_CATEGORIES, NOTIFICATION_LABELS, type InboxItem, type InboxPage, type NotificationCategory, type SupportInboxItem } from "@/lib/notification-inbox";
import { ensureCustomerPush, setPushAccount } from "@/lib/customer-push";
import { NotificationSettings } from "./notification-settings";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import motionStyles from "../customer/customer-shell.module.css";
const empty: InboxPage = { items: [], unread: { DELIVERY: 0, RIDE: 0, SUPPORT: 0 } };
const icons = { DELIVERY: Package, RIDE: Bike, SUPPORT: MessageCircle };
const expiryCopy = {
  DELIVERY: { title: "Delivery request expired", detail: "No rider accepted in time." },
  RIDE: { title: "Ride request expired", detail: "No driver accepted in time." },
};
function Badge({ count }: { count: number }) {
  return count > 0 ? <span aria-hidden="true" className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold leading-none text-white">{count > 99 ? "99+" : count}</span> : null;
}

export function NotificationInbox({ onBooking }: { onBooking: (id: string, type: "DELIVERY" | "RIDE") => void }) {
  const online = useOnlineStatus();
  const id = useAppStore(state => state.user?.id ?? "anonymous");
  const owner = useRef(id);
  useEffect(() => {
    owner.current = id;
    void setPushAccount(id === "anonymous" ? null : id).catch(() => {});
    return () => { owner.current = ""; };
  }, [id]);
  const version = useRef(0);
  const [legacy, saveLegacy] = useCustomerData<BookingNotification[]>(id, "notification-inbox-v2", [], true);
  const [preferences] = useCustomerData(id, "notifications", { inApp: true, browser: false }, true);
  const [open, setOpen] = useState(false);
  const [confirmDismissAll, setConfirmDismissAll] = useState(false);
  const [category, setCategory] = useState<NotificationCategory>("DELIVERY");
  const [state, setState] = useState<{ owner: string; page: InboxPage; support: SupportInboxItem[] } | null>(null);
  const [error, setError] = useState("");
  const [savingFor, setSavingFor] = useState<string | null>(null);
  const saving = useRef<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const busy = savingFor === id;
  const router = useRouter();
  const current = state?.owner === id ? state : null;
  const inbox = combineInbox(current?.page ?? empty, legacy, current?.support ?? []);
  const unread = NOTIFICATION_CATEGORIES.reduce((total, key) => total + inbox.unread[key], 0);
  async function refresh(signal?: AbortSignal) {
    if (id === "anonymous" || !navigator.onLine || saving.current === id) return;
    const request = ++version.current;
    try {
      const page = await customerResponse<InboxPage>(await fetch("/api/notifications", { cache: "no-store", signal }), "Couldn’t load notifications. Try again.");
      if (signal?.aborted || owner.current !== id || request !== version.current) return;
      setState({ owner: id, page, support: page.support ?? [] }); setError("");
    } catch (failure) { if (!signal?.aborted && owner.current === id && request === version.current) setError((failure as Error).message); }
  }
  useVisiblePoll(id !== "anonymous" ? `${id}:notifications` : "", refresh, 15000);
  useEffect(() => {
    const changed = () => void refresh();
    const pushed = (event: MessageEvent) => { if (event.data?.type === "FETCHIT_PUSH" && event.data.customerId === id) changed(); };
    window.addEventListener("fetchit:support-updated", changed);
    window.addEventListener("fetchit:notifications-updated", changed);
    navigator.serviceWorker?.addEventListener("message", pushed);
    return () => {
      window.removeEventListener("fetchit:support-updated", changed);
      window.removeEventListener("fetchit:notifications-updated", changed);
      navigator.serviceWorker?.removeEventListener("message", pushed);
    };
  }, [id]);
  useEffect(() => {
    if (id !== "anonymous" && preferences.browser && "Notification" in window && Notification.permission === "granted" && "serviceWorker" in navigator) {
      void ensureCustomerPush(id).catch(() => { if (owner.current === id) setError("Background alerts couldn’t reconnect. Open notification settings to enable them again."); });
    }
  }, [id, preferences.browser]);
  async function changeNotifications(action: "read" | "dismiss" | "dismissAll", item?: InboxItem) {
    const all = action === "dismissAll";
    const before = current?.page.asOf;
    if (saving.current === id || (all && !before)) return;
    const selected = (item ? [item] : inbox.items.filter(entry => all || entry.category === category)).filter(entry => action !== "read" || !entry.read);
    if (!all && !selected.length && (item || !inbox.unread[category])) return;
    if (!navigator.onLine) { setError("Reconnect to update your notifications."); return; }
    saving.current = id;
    version.current++;
    setSavingFor(id); setError(""); setFeedback("Saving changes…");
    const serverIds = new Set(selected.filter(entry => !entry.legacy).map(entry => entry.id));
    const supportIds = new Set(selected.filter(entry => entry.legacy === "support").map(entry => entry.id));
    const legacyIds = new Set(legacy.filter(entry => all || selected.some(selected => selected.legacy === "booking" ? selected.id === entry.id : selected.bookingId === entry.bookingId && selected.status === entry.status)).map(entry => entry.id));
    const dismiss = action !== "read";
    // Apply feedback immediately. In-flight polls cannot overwrite this snapshot
    // while it is saving; a failed write restores only the affected state.
    if (current) setState({ owner: id, page: { ...current.page,
      items: current.page.items.map(entry => serverIds.has(entry.id) ? { ...entry, read: true, ...(dismiss ? { dismissed: true } : {}) } : entry),
      unread: Object.fromEntries(NOTIFICATION_CATEGORIES.map(key => [key, all || (!item && key === category) ? 0 : Math.max(0, current.page.unread[key] - selected.filter(entry => !entry.legacy && !entry.read && entry.category === key).length)])) as InboxPage["unread"],
    }, support: current.support.flatMap(entry => supportIds.has(entry.id) ? dismiss ? [] : [{ ...entry, read: true }] : [entry]) });
    saveLegacy(previous => previous.flatMap(entry => legacyIds.has(entry.id) ? dismiss ? [] : [{ ...entry, read: true }] : [entry]));
    try {
      if (serverIds.size || supportIds.size || !item) await customerResponse(await fetch("/api/notifications", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify(all ? { action, before } : { action, ...(item ? { ids: [...serverIds] } : { category }), supportIds: [...supportIds], before }),
      }), all ? "Couldn’t dismiss all notifications. Try again." : dismiss ? "Couldn’t dismiss this notification. Try again." : "Couldn’t mark notifications as read. Try again.");
      if (owner.current !== id) return;
      setFeedback(all ? "All notifications dismissed." : dismiss ? "Notification dismissed." : "Marked as read.");
    } catch (failure) { if (owner.current === id) {
      setState(current);
      saveLegacy(previous => [...previous.filter(entry => !legacyIds.has(entry.id)), ...legacy.filter(entry => legacyIds.has(entry.id))]);
      setFeedback(""); setError(failure instanceof Error && failure.name === "TimeoutError" ? "We couldn’t confirm this notification change. Reconnect and retry; your booking is kept." : (failure as Error).message);
    } }
    finally { if (saving.current === id) { saving.current = null; setSavingFor(previous => previous === id ? null : previous); } }
  }
  return <>
    <Button variant="outline" size="icon" className="relative h-12 w-12 shrink-0" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`} onClick={() => { setOpen(true); void refresh(); }}>
      <Bell className="h-4 w-4" /><span className="absolute -right-1 -top-1"><Badge count={unread} /></span>
    </Button>
    <Dialog open={open} onOpenChange={next => { setOpen(next); if (!next) setConfirmDismissAll(false); }}><DialogContent className="max-h-[90dvh] gap-3 overflow-y-auto rounded-2xl sm:max-w-lg">
      <DialogHeader className="min-h-9 justify-center text-left"><DialogTitle>Notifications</DialogTitle><DialogDescription className="sr-only">Booking and support notifications, grouped by service.</DialogDescription></DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error} <button className="underline" onClick={() => void refresh()}>Retry</button></p>}
      <p role="status" className="sr-only">{feedback}</p>
      {busy && <SlowRequestFeedback message="Still saving your changes…"/>}
      {!online && <p role="status" className="text-sm text-muted-foreground">You’re offline. Saved notifications may be out of date.</p>}
      <Tabs className={motionStyles.inboxTabs} value={category} onValueChange={value => setCategory(value as NotificationCategory)}>
        <TabsList aria-label="Notification categories" className="grid h-auto w-full grid-cols-3 gap-1 sm:h-auto">
          {NOTIFICATION_CATEGORIES.map(key => {
            const Icon = icons[key];
            const service = key === "SUPPORT" ? undefined : key;
            const count = inbox.unread[key];
            return <TabsTrigger key={key} value={key} data-service-kind={service}
              className={`min-h-12 min-w-0 flex-wrap gap-1 px-1 py-2 text-xs sm:min-h-12 sm:text-sm ${service && category === key ? "service-surface" : ""}`}
              aria-label={`${NOTIFICATION_LABELS[key]}${count ? `, ${count} unread` : ""}`}>
              <Icon aria-hidden="true" className={`hidden size-4 min-[480px]:block ${service ? "service-ink" : ""}`} />
              <span className={service ? "service-ink" : undefined}>{NOTIFICATION_LABELS[key]}</span>
              <Badge count={count} />
            </TabsTrigger>;
          })}
        </TabsList>
        {NOTIFICATION_CATEGORIES.map(key => {
          const service = key === "SUPPORT" ? undefined : key;
          const items = inbox.items.filter(item => item.category === key);
          return <TabsContent key={key} value={key} data-service-kind={service} className="min-w-0">
            {inbox.unread[key] > 0 && <div className="mb-1 flex justify-end">
              <Button variant="ghost" size="sm" className="min-h-12" disabled={busy || !online} onClick={() => void changeNotifications("read")}>Mark all as read</Button>
            </div>}
            {!current && !error && online && !items.length ? <div role="status" className="space-y-2 py-6 text-center text-sm text-muted-foreground">
              <p>Loading updates…</p><SlowRequestFeedback message="Still checking for updates…"/>
            </div> : items.length ? <ul className="space-y-2">{items.map(item => {
              const expiry = service && item.title === "Your request expired" ? expiryCopy[service] : null;
              const title = expiry?.title ?? item.title;
              const detail = expiry?.detail ?? (service ? "" : item.body);
              const date = new Date(item.createdAt);
              return <li key={`${item.legacy ?? "server"}:${item.id}`}
                className={`flex min-w-0 items-start gap-1 rounded-xl border bg-card p-1 ${!item.read && service ? "service-surface" : ""}`}>
                <button type="button" className="min-h-12 min-w-0 flex-1 rounded-lg px-2.5 py-2 text-left hover:bg-foreground/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring" onClick={() => {
                  void changeNotifications("read", item); setOpen(false);
                  if (item.category === "SUPPORT" && item.ticketId) router.push(`/help?ticket=${encodeURIComponent(item.ticketId)}`);
                  else if (item.bookingId && item.category !== "SUPPORT") onBooking(item.bookingId, item.category);
                }}>
                  <span className="flex items-baseline gap-2">
                    <span className={`min-w-0 break-words text-sm font-semibold ${service ? "service-ink" : ""}`}>{title}</span>
                    {!item.read && <span className="size-2 shrink-0 rounded-full bg-red-600"><span className="sr-only">Unread</span></span>}
                  </span>
                  {detail && <span className="mt-0.5 block break-words text-sm text-foreground">{detail}</span>}
                  <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                    {service && item.body && <span className="break-all">{item.body}</span>}
                    <time dateTime={item.createdAt} title={date.toLocaleString()}>{date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</time>
                  </span>
                </button>
                <Button type="button" variant="ghost" size="icon" className="size-12 shrink-0 text-muted-foreground sm:size-12" disabled={busy || !online}
                  aria-label={`Dismiss notification: ${title}${service && item.body ? `, ${item.body}` : ""}`} title="Dismiss notification"
                  onClick={() => void changeNotifications("dismiss", item)}>
                  <Trash2 aria-hidden="true" className="size-4" />
                </Button>
              </li>;
            })}</ul> : <p className="py-6 text-center text-sm text-muted-foreground">{!online ? "Reconnect to check for updates." : error && !current ? "Updates are unavailable." : `No ${service === "DELIVERY" ? "delivery" : service === "RIDE" ? "ride" : "support"} notifications yet.`}</p>}
          </TabsContent>;
        })}
      </Tabs>
      {(inbox.items.length > 0 || unread > 0) && <Dialog open={confirmDismissAll} onOpenChange={setConfirmDismissAll}>
        <DialogTrigger asChild>
          <Button type="button" variant="ghost" className="min-h-12 justify-self-start px-2 text-destructive" disabled={busy || !online || !current?.page.asOf}>Dismiss all</Button>
        </DialogTrigger>
        <DialogContent className="rounded-2xl sm:max-w-sm">
          <DialogHeader className="min-h-9 justify-center text-left">
            <DialogTitle>Dismiss all notifications?</DialogTitle>
            <DialogDescription>Clears Deliveries, Rides, and Support from this inbox. Your bookings and conversations are kept.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" autoFocus onClick={() => setConfirmDismissAll(false)}>Cancel</Button>
            <Button type="button" variant="destructive" disabled={busy || !online} onClick={() => { setConfirmDismissAll(false); void changeNotifications("dismissAll"); }}>Dismiss all</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
      <details className="group border-t pt-1">
        <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-lg text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring">
          Notification settings<ChevronDown aria-hidden="true" className="size-4 text-muted-foreground group-open:rotate-180" />
        </summary>
        <div className="pb-1"><NotificationSettings /></div>
      </details>
    </DialogContent></Dialog>
  </>;
}
