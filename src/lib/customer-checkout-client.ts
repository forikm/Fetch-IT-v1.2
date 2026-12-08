import { customerResponse } from "./customer-request";

export function checkoutIdFromUrl(url?: string) {
  return /^\/checkout\/([a-zA-Z0-9_-]+)$/.exec(url ?? "")?.[1];
}

export async function closeCheckout(checkoutId: string, signal = AbortSignal.timeout(40_000)) {
  const response = await fetch(`/api/checkouts/${encodeURIComponent(checkoutId)}`, {
    method: "PATCH", cache: "no-store", signal,
  });
  return customerResponse<{ bookingId: string | null }>(
    response, "Couldn’t close the previous checkout. Try again.",
  );
}
