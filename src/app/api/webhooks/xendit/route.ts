import { CustomerError } from "@/lib/customer-access";
import { db } from "@/lib/db";
import { handleXenditWebhook } from "@/lib/online-checkout";
import { PaymentError } from "@/lib/payments";
import { isXenditSessionId, validXenditTestWebhook, xenditTestEnabled } from "@/lib/xendit-test";

export async function POST(request: Request) {
  const token = process.env.XENDIT_TEST_WEBHOOK_TOKEN?.trim();
  if (!token || !xenditTestEnabled()) return new Response(null, { status: 404 });
  if (!validXenditTestWebhook(request.headers.get("x-callback-token"), token)) return new Response(null, { status: 401 });
  try {
    const event = await request.json();
    if (event?.event === "payment_session.completed" || event?.event === "payment_session.expired") {
      const sessionId = event.data?.payment_session_id;
      if (!isXenditSessionId(sessionId)) return new Response(null, { status: 400 });
      const status = await handleXenditWebhook(db, sessionId);
      if (status === "PENDING") return new Response(null, { status: 503 });
    }
    return new Response(null, { status: 200 });
  } catch (error) {
    if (error instanceof SyntaxError) return new Response(null, { status: 400 });
    if (error instanceof PaymentError && [404, 409, 422].includes(error.status)) return new Response(null, { status: 200 });
    return new Response(null, { status: error instanceof CustomerError ? error.status : 503 });
  }
}
