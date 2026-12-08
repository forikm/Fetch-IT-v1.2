import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import styles from "./booking-feedback.module.css";

export function BookingFeedbackCard({ title, message, label, icon: Icon, tone, searching = false, children }: {
  title: string; message?: string | null; label?: string; icon: LucideIcon; tone?: "warning"; searching?: boolean; children?: ReactNode;
}) {
  return <section aria-label="Booking status" data-tone={tone} className={`${styles.surface} ${styles.card} space-y-3`}>
    <div role="status" aria-live="polite" aria-atomic="true">
      <div key={title} className={`${styles.content} space-y-3`}>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className={`${styles.icon} grid size-11 shrink-0 place-items-center rounded-xl`}><Icon className="size-5" aria-hidden="true" /></span>
          {label && <span className={styles.badge}>{label}</span>}
        </div>
        <h3 className="text-2xl leading-tight font-semibold tracking-tight">{title}</h3>
        {message && <p className="text-sm leading-relaxed text-muted-foreground">{message}</p>}
        {searching && <div aria-hidden="true" className={styles.scan} />}
      </div>
    </div>
    {children}
  </section>;
}
