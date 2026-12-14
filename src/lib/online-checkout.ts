import { queueAutomaticMatching } from './automatching';
import { queueRiderPushTask } from "./rider-push-tasks";
import { schedulePushDelivery } from "./push-delivery";
import { scheduleReceiptDelivery } from "./receipt-email";
import { createHash, randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { CustomerError } from "./customer-access";
import { PaymentError } from "./payments";
import { generateTicketId } from "./ticket";
import { generateRefCode } from "./fare";
import { priceBookingReward } from "./booking-rewards";
import { cashDueForBooking, isDemoPayment } from "./payment-policy";
import { bookingServiceAreaError } from "./service-area";
import { requireCompletedBookingRatings } from "./booking-rating";
import { requirePassengerRideSlot } from "./active-passenger-ride";
import { lockCustomerBookingPolicy, requireCustomerBookingsOpen } from "./customer-cancellation";
import { cancelXenditTestSession, createXenditTestSession, retrieveXenditTestSession, xenditTestConfig, xenditTestEnabled, type XenditTestSession } from "./xendit-test";

type Actor = { uid: string; name: string; role: string };
type BookingInput = Omit<Prisma.BookingUncheckedCreateInput, "refCode" | "ticketId">;
type Outcome = "SUCCEEDED" | "FAILED" | "CANCELLED";

function fingerprint(body: unknown): string {
  // Reordered JSON fields must not invalidate a retry with identical details.
  const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object"
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)])) : value;
  const stable = body && typeof body === "object" ? Object.fromEntries(Object.entries(body).filter(([key])=>key !== "routeQuote")) : body;
  return createHash("sha256").update(JSON.stringify(canonical(stable))).digest("hex");
}

type CheckoutReward = { voucherId: string; due: number };

function checkoutAmount(order: BookingInput) {
  const amount = cashDueForBooking(order.totalFare, order.rewardDiscount);
  if (!amount) throw new PaymentError("Review your voucher and fare before paying.", 409);
  return amount;
}

async function validateVoucher(tx: Prisma.TransactionClient, id: string, order: BookingInput, reward: CheckoutReward) {
  const quote = await priceBookingReward(tx, { ...order, type: order.type ?? "DELIVERY" }, reward.voucherId, reward.due, id);
  if (!quote.due) throw new PaymentError("This ride is already covered by your voucher.", 409);
  return { rewardVoucherId: reward.voucherId, rewardStamps: quote.points, rewardDiscount: quote.discount };
}

export async function prepareOnlineCheckout(db: PrismaClient, data: BookingInput, body: unknown, reward?: CheckoutReward) {
  const id = data.id ?? `checkout_${randomUUID()}`;
  const requestHash = fingerprint(body);
  return db.$transaction(async tx => {
    // The unique insert waits for a concurrent request before taking the lock.
    // An empty Prisma upsert can otherwise race through find-then-create.
    const expiresAt = new Date(Date.now() + 20 * 60_000);
    await tx.$executeRaw`INSERT INTO "CheckoutDraft" ("id", "customerId", "requestHash", "bookingData", "expiresAt")
      VALUES (${id}, ${data.customerId}, ${requestHash}, ${JSON.stringify(data)}::jsonb, ${expiresAt})
      ON CONFLICT ("id") DO NOTHING`;
    await tx.$queryRaw`SELECT "id" FROM "CheckoutDraft" WHERE "id" = ${id} FOR UPDATE`;
    const draft = await tx.checkoutDraft.findUniqueOrThrow({ where: { id } });
    if (draft.customerId !== data.customerId || draft.requestHash !== requestHash) throw new CustomerError("This checkout request was already used for different details. Check its status before starting another booking.", 409, "BOOKING_ATTEMPT_CONFLICT");
    if (draft.bookingId) return { bookingId: draft.bookingId };
    await lockCustomerBookingPolicy(tx, data.customerId);
    await requireCustomerBookingsOpen(tx, data.customerId);
    await requirePassengerRideSlot(tx, data.customerId, data.type, draft.id);
    await requireCompletedBookingRatings(tx, data.customerId);
    const previousFare = (draft.bookingData as { totalFare?: unknown }).totalFare;
    if (Number(previousFare) !== Number(data.totalFare)) throw new CustomerError("The fare changed. Review the new fare and confirm again.", 409);
    if (draft.expiresAt <= new Date()) throw new CustomerError("This fare has expired. Review your details and start a new checkout.", 409);
    const pending = await tx.demoCheckout.findFirst({ where: { draftId: id, status: "PENDING" } });
    if (pending) return { checkoutUrl: `/checkout/${pending.id}` };
    if (reward) {
      const fields = await validateVoucher(tx, id, data, reward);
      // Only persist the server quote. The original fare remains the payout basis.
      await tx.checkoutDraft.update({ where: { id }, data: {
        bookingData: { ...(draft.bookingData as Prisma.JsonObject), ...fields },
      } });
    }
    const previous = await tx.demoCheckout.findFirst({
      where: { draftId: id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], include: { xenditTestSession: true },
    });
    const xendit = previous ? !!previous.xenditTestSession : !!xenditTestConfig();
    const checkout = await tx.demoCheckout.create({ data: { draftId: id, ...(xendit && { xenditTestSession: { create: {} } }) } });
    return { checkoutUrl: `/checkout/${checkout.id}` };
  }, { maxWait: 10000, timeout: 20000 });
}

export async function resolveOnlineCheckout(db: PrismaClient, checkoutId: string, actor: Actor, outcome: unknown) {
  if (outcome !== "SUCCEEDED" && outcome !== "FAILED" && outcome !== "CANCELLED") throw new PaymentError("Choose a valid payment result.");
  return settleOnlineCheckout(db, checkoutId, actor, outcome);
}

async function settleOnlineCheckout(db: PrismaClient, checkoutId: string, actor: Actor, outcome: Outcome, xendit?: XenditTestSession) {
  return db.$transaction(async tx => {
    const attempt = await tx.demoCheckout.findUnique({ where: { id: checkoutId } });
    if (!attempt?.draftId) throw new PaymentError("Checkout not found.", 404);
    await tx.$queryRaw`SELECT "id" FROM "CheckoutDraft" WHERE "id" = ${attempt.draftId} FOR UPDATE`;
    const draft = await tx.checkoutDraft.findUniqueOrThrow({ where: { id: attempt.draftId } });
    if (actor.role !== "CUSTOMER" || draft.customerId !== actor.uid) throw new PaymentError("Checkout not found.", 404);
    const checkout = await tx.demoCheckout.findUniqueOrThrow({ where: { id: checkoutId }, include: { xenditTestSession: true } });
    if (checkout.xenditTestSession && (!xendit || checkout.xenditTestSession.sessionId !== xendit.id)) {
      throw new PaymentError("Xendit must verify the result of this test payment.", 409);
    }
    if (checkout.status !== "PENDING") {
      if (checkout.status !== outcome) throw new PaymentError("This payment result has already been recorded.", 409);
      return draft.bookingId ? tx.booking.findUniqueOrThrow({ where: { id: draft.bookingId } }) : null;
    }
    if (draft.bookingId) throw new PaymentError("This request already has a booking.", 409);
    const now = new Date();
    const paidAt = xendit?.paidAt ?? now;
    if ((!xendit || outcome === "SUCCEEDED") && draft.expiresAt <= paidAt) throw new PaymentError("This fare has expired. Return to Fetch-It for a new checkout.", 409);
    const data = draft.bookingData as unknown as BookingInput;
    if (!isDemoPayment(String(data.paymentMethod)) || (data.type !== "RIDE" && data.type !== "DELIVERY")) throw new PaymentError("Checkout details are unavailable.", 409);
    if (outcome === "SUCCEEDED") {
      await lockCustomerBookingPolicy(tx, actor.uid);
      await requireCustomerBookingsOpen(tx, actor.uid);
      await requirePassengerRideSlot(tx, actor.uid, data.type, draft.id, !!xendit);
      await requireCompletedBookingRatings(tx, actor.uid);
      const coverageError = bookingServiceAreaError({ lat: data.pickupLat, lng: data.pickupLng }, { lat: data.dropoffLat, lng: data.dropoffLng });
      if (coverageError) throw new PaymentError(coverageError, 422);
    }
    const scheduledAt = data.scheduledAt ? new Date(data.scheduledAt) : null;
    if ((!xendit || outcome === "SUCCEEDED") && scheduledAt && scheduledAt <= paidAt) {
      throw new PaymentError("The pickup time has passed. Choose a new time before paying.", 409);
    }
    await tx.demoCheckout.update({ where: { id: checkoutId }, data: { status: outcome, resolvedAt: now } });
    if (outcome !== "SUCCEEDED") return null;
    // Payment, booking, ticket, and audit commit together or all roll back.
    const ticketId = await generateTicketId(tx, data.type);
    const reference = xendit ? `TEST-XENDIT-${xendit.paymentId}` : `TEST-${checkout.id}`;
    const reason = xendit ? "Xendit sandbox payment verified in PHP. No money charged."
      : "Test settlement; no money charged. Booking created after payment success.";
    const paid = checkoutAmount(data);
    const customer = { actorId: actor.uid, actorName: actor.name, actorRole: "CUSTOMER" as const };
    const events: Prisma.PaymentEventCreateWithoutBookingInput[] = [];
    if (data.rewardVoucherId) events.push({
      ...customer, action: "REWARD_APPLIED", fromStatus: "UNPAID", toStatus: "UNPAID",
      amount: data.rewardDiscount, reason: `${data.rewardStamps}-point voucher applied to the booking fare.`,
    });
    events.push({ ...customer, action: "DEMO_CHECKOUT_SUCCEEDED", fromStatus: "UNPAID", toStatus: "PAID", amount: paid, reference, reason });
    const booking = await tx.booking.create({ data: { ...data, id: draft.id, scheduledAt,
      ticketId, refCode: generateRefCode(data.type === "RIDE" ? "RIDE" : "FIT"),
      paymentStatus: "PAID", paidAt, receiptEmailQueuedAt: now, receiptEmailNextAttemptAt: now, customerPaidAt: paidAt, customerPaidAmount: paid,
      paymentReference: reference,
      paymentEvents: { create: events },
    } });
    await queueAutomaticMatching(tx, booking);
    await queueRiderPushTask(tx, booking.id, "NEW_REQUEST", booking.id);
    await tx.checkoutDraft.update({ where: { id: draft.id }, data: { bookingId: booking.id } });
    return booking;
  }, { maxWait: 10000, timeout: 20000 }).then(booking => {
    if (booking?.paymentStatus === "PAID") { scheduleReceiptDelivery(db); schedulePushDelivery(); }
    return booking;
  });
}

async function settleXenditSession(db: PrismaClient, checkoutId: string, actor: Actor, session: XenditTestSession) {
  if (session.status === "ACTIVE") return "PENDING";
  const outcome = session.status === "COMPLETED" ? "SUCCEEDED" : "CANCELLED";
  await settleOnlineCheckout(db, checkoutId, actor, outcome, session);
  return outcome;
}

export async function handleXenditCheckout(db: PrismaClient, checkoutId: string, actor: Actor, action: "start" | "check") {
  const checkout = await db.demoCheckout.findUnique({ where: { id: checkoutId }, include: { draft: true, xenditTestSession: true } });
  const draft = checkout?.draft;
  if (!checkout?.xenditTestSession || !draft || draft.customerId !== actor.uid || actor.role !== "CUSTOMER") {
    throw new PaymentError("Xendit test checkout not found.", 404);
  }
  if (checkout.status !== "PENDING") return { status: checkout.status };
  if (action === "start") await requireCustomerBookingsOpen(db, actor.uid);
  const config = xenditTestConfig();
  if (!config) throw new PaymentError("Xendit test checkout is disabled.", 503);
  const order = draft.bookingData as unknown as BookingInput;
  const expected = { checkoutId, fare: checkoutAmount(order) };
  let { sessionId } = checkout.xenditTestSession;

  if (!sessionId && action === "start") {
    // Only a session saved under the draft lock may be shared with the customer.
    const result = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "CheckoutDraft" WHERE "id" = ${draft.id} FOR UPDATE`;
      const current = await tx.demoCheckout.findUniqueOrThrow({ where: { id: checkoutId }, include: { xenditTestSession: true } });
      if (current.status !== "PENDING") return { status: current.status };
      if (current.xenditTestSession?.sessionId) return { sessionId: current.xenditTestSession.sessionId };
      const currentDraft = await tx.checkoutDraft.findUniqueOrThrow({ where: { id: draft.id } });
      if (currentDraft.bookingId || currentDraft.expiresAt <= new Date()) return { status: "CANCELLED" as const };
      if (order.type === "RIDE" || order.rewardVoucherId) {
        await lockCustomerBookingPolicy(tx, actor.uid);
        if (currentDraft.expiresAt <= new Date()) return { status: "CANCELLED" as const };
        await requirePassengerRideSlot(tx, actor.uid, order.type, draft.id);
      }
      const expiresAt = order.scheduledAt && new Date(order.scheduledAt) < currentDraft.expiresAt ? new Date(order.scheduledAt) : currentDraft.expiresAt;
      const session = await createXenditTestSession(config, expected, String(order.paymentMethod), expiresAt);
      await tx.xenditTestSession.update({ where: { checkoutId }, data: { sessionId: session.id } });
      return { sessionId: session.id, session };
    }, { maxWait: 10000, timeout: 20000 });
    if (result.status) return { status: result.status };
    if (result.session) {
      const status = await settleXenditSession(db, checkoutId, actor, result.session);
      return { status, checkoutUrl: result.session.checkoutUrl };
    }
    sessionId = result.sessionId;
  }
  if (!sessionId) return { status: "PENDING" };

  const session = await retrieveXenditTestSession(config, expected, sessionId);
  const status = await settleXenditSession(db, checkoutId, actor, session);
  return { status, checkoutUrl: action === "start" && draft.expiresAt > new Date() ? session.checkoutUrl : undefined };
}

export async function handleXenditWebhook(db: PrismaClient, sessionId: string) {
  if (!xenditTestEnabled()) return;
  const saved = await db.xenditTestSession.findUnique({ where: { sessionId }, include: {
    checkout: { include: { draft: { include: { customer: { select: { id: true, name: true, role: true, isBanned: true } } } } } },
  } });
  const customer = saved?.checkout.draft?.customer;
  if (!saved || saved.checkout.status !== "PENDING" || !customer || customer.role !== "CUSTOMER" || customer.isBanned) return;
  const result = await handleXenditCheckout(db, saved.checkoutId, { uid: customer.id, name: customer.name, role: customer.role }, "check");
  return result.status;
}

/** Seal the checkout draft before the client can submit with another payment method. */
export async function closeOnlineCheckout(db: PrismaClient, checkoutId: string, actor: Actor) {
  if (actor.role !== "CUSTOMER") throw new PaymentError("Checkout not found.", 404);
  const result = await db.$transaction(async tx => {
    const attempt = await tx.demoCheckout.findUnique({ where: { id: checkoutId }, select: { draftId: true } });
    if (!attempt?.draftId) throw new PaymentError("Checkout not found.", 404);
    await tx.$queryRaw`SELECT "id" FROM "CheckoutDraft" WHERE "id" = ${attempt.draftId} FOR UPDATE`;
    const draft = await tx.checkoutDraft.findUniqueOrThrow({ where: { id: attempt.draftId } });
    if (draft.customerId !== actor.uid) throw new PaymentError("Checkout not found.", 404);
    if (draft.bookingId) return { bookingId: draft.bookingId };
    const pending = await tx.demoCheckout.findMany({
      where: { draftId: draft.id, status: "PENDING" }, include: { xenditTestSession: true },
    });
    for (const checkout of pending) {
      const sessionId = checkout.xenditTestSession?.sessionId;
      if (sessionId) {
        const config = xenditTestConfig();
        if (!config) throw new PaymentError("Couldn’t verify the previous test payment. Try again later.", 503);
        const order = draft.bookingData as unknown as BookingInput;
        const session = await cancelXenditTestSession(config, { checkoutId: checkout.id, fare: checkoutAmount(order) }, sessionId);
        if (session.status === "COMPLETED") return { settled: { checkoutId: checkout.id, session } };
      }
      await tx.demoCheckout.update({ where: { id: checkout.id }, data: { status: "CANCELLED", resolvedAt: new Date() } });
    }
    const now = new Date();
    if (draft.expiresAt > now) await tx.checkoutDraft.update({ where: { id: draft.id }, data: { expiresAt: now } });
    return {};
  }, { maxWait: 10000, timeout: 25000 });
  if (result.settled) {
    const { checkoutId, session } = result.settled;
    const booking = await settleOnlineCheckout(db, checkoutId, actor, "SUCCEEDED", session);
    if (!booking) throw new PaymentError("Check the previous payment again before changing methods.", 409);
    return { bookingId: booking.id };
  }
  return { bookingId: result.bookingId ?? null };
}

export async function retryOnlineCheckout(db: PrismaClient, checkoutId: string, actor: Actor) {
  return db.$transaction(async tx => {
    const attempt = await tx.demoCheckout.findUnique({ where: { id: checkoutId }, include: { xenditTestSession: true } });
    if (!attempt?.draftId) throw new PaymentError("Checkout not found.", 404);
    await tx.$queryRaw`SELECT "id" FROM "CheckoutDraft" WHERE "id" = ${attempt.draftId} FOR UPDATE`;
    const draft = await tx.checkoutDraft.findUniqueOrThrow({ where: { id: attempt.draftId } });
    if (actor.role !== "CUSTOMER" || draft.customerId !== actor.uid) throw new PaymentError("Checkout not found.", 404);
    if (draft.bookingId || draft.expiresAt <= new Date()) throw new PaymentError("Return to Fetch-It to review your request.", 409);
    await lockCustomerBookingPolicy(tx, actor.uid);
    await requireCustomerBookingsOpen(tx, actor.uid);
    const order = draft.bookingData as unknown as BookingInput;
    await requirePassengerRideSlot(tx, actor.uid, order.type, draft.id);
    await requireCompletedBookingRatings(tx, actor.uid);
    const pending = await tx.demoCheckout.findFirst({ where: { draftId: draft.id, status: "PENDING" } });
    if (!pending && order.rewardVoucherId) {
      await validateVoucher(tx, draft.id, order, { voucherId: order.rewardVoucherId, due: checkoutAmount(order) });
    }
    const checkout = pending ?? await tx.demoCheckout.create({ data: {
      draftId: draft.id, ...(attempt.xenditTestSession && { xenditTestSession: { create: {} } }),
    } });
    return { checkoutUrl: `/checkout/${checkout.id}` };
  }, { maxWait: 10000, timeout: 20000 });
}
