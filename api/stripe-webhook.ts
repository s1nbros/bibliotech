import type { IncomingMessage, ServerResponse } from "node:http";
import type Stripe from "stripe";
import { billingClient, catalog, monthlyPrice, ownsCustomer, subscriptionStatus } from "./billing.js";

export const config = { api: { bodyParser: false } };

export async function reconcile(stripe: Stripe, event: Stripe.Event, c = catalog({})) {
  if (event.livemode !== c.live) throw new Error("Wrong Stripe environment");
  let risk: { invoice: string; key: string } | undefined;
  let customer: string | Stripe.Customer | Stripe.DeletedCustomer | null;
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      if (event.data.object.mode !== "subscription" || event.data.object.payment_status !== "paid") return;
      customer = event.data.object.customer;
      break;
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
    case "customer.subscription.paused":
    case "customer.subscription.resumed":
    case "invoice.paid":
    case "invoice.payment_failed":
      customer = event.data.object.customer;
      break;
    case "charge.refunded":
    case "charge.dispute.created":
    case "charge.dispute.closed":
    case "radar.early_fraud_warning.created": {
      const source = event.type === "charge.refunded" ? event.data.object : event.data.object.charge;
      const charge = await stripe.charges.retrieve(typeof source === "string" ? source : source.id);
      customer = charge.customer;
      if (!customer || !charge.payment_intent) return;
      const intent = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent.id;
      const payments = await stripe.invoicePayments.list({ payment: { type: "payment_intent", payment_intent: intent },
        expand: ["data.invoice"] });
      const invoice = payments.data.map(p => p.invoice).find(i => typeof i !== "string" && !i.deleted &&
        i.customer === customer && i.parent?.subscription_details?.subscription);
      if (!invoice || typeof invoice === "string" || invoice.deleted) return;
      const key = charge.refunded ? "studymanor_refunded" :
        event.type === "charge.dispute.closed" && event.data.object.status === "lost" ? "studymanor_lost" :
        event.type === "radar.early_fraud_warning.created" ? "studymanor_fraud_warning" :
        event.type === "charge.refunded" ? "studymanor_partial_refund" : "studymanor_dispute";
      risk = { invoice: invoice.id, key };
      break;
    }
    default: return;
  }
  if (!customer) return;
  if (!await monthlyPrice(stripe, c)) throw new Error("Missing billing price");
  const owner = await stripe.customers.retrieve(typeof customer === "string" ? customer : customer.id);
  if (owner.deleted) return;
  const uid = owner.metadata.studymanor_user;
  if (!uid || !ownsCustomer(owner, uid, c)) return;

  if (risk) {
    // Limit payment flags to the current StudyManor invoice. Late events for
    // old invoices and unrelated products cannot revoke a newer paid period.
    const subs = await stripe.subscriptions.list({ customer: owner.id, price: c.price, status: "all", limit: 100 });
    if (!subs.data.some(s => s.latest_invoice === risk.invoice && s.metadata.studymanor_user === uid &&
        s.metadata.plan === "studymanor_pro" && s.livemode === c.live)) return;
    if (owner.metadata[risk.key] !== risk.invoice) {
      await stripe.customers.update(owner.id, { metadata: { [risk.key]: risk.invoice } });
      owner.metadata[risk.key] = risk.invoice;
    }
  }
  // Mirror the current entitlement on the customer for inspection.
  // Never apply an event's old status directly. Retries converge on Stripe's
  // latest invoice and the app independently checks that invoice on access.
  const status = await subscriptionStatus(stripe, owner.id, uid, c, owner.metadata);
  const access = status.pro ? "pro" : "free";
  const until = status.endsAt?.toString() ?? "";
  if (owner.metadata.studymanor_access === access && (owner.metadata.studymanor_until ?? "") === until) return;
  await stripe.customers.update(owner.id, {
    metadata: { studymanor_access: access, studymanor_until: until },
  });
}

export async function handleWebhook(req: IncomingMessage, res: ServerResponse, env: NodeJS.ProcessEnv,
  stripe = billingClient(env)) {
  const end = (code: number) => { res.statusCode = code; res.end(); };
  if (req.method !== "POST") return end(405);
  const signature = req.headers["stripe-signature"];
  if (typeof signature !== "string") return end(400);
  const secret = env.STRIPE_WEBHOOK_SECRET;
  const c = catalog(env);
  if (!stripe || !secret) return end(503);
  let event: Stripe.Event;
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 1024 * 1024) return end(413);
      chunks.push(Buffer.from(chunk));
    }
    event = stripe.webhooks.constructEvent(Buffer.concat(chunks), signature, secret);
    if (event.livemode !== c.live) return end(400);
  } catch { return end(400); }
  try {
    await reconcile(stripe, event, c);
    return end(200);
  } catch { return end(502); } // Stripe retries transient failures.
}

export default function webhook(req: IncomingMessage, res: ServerResponse) {
  return handleWebhook(req, res, process.env);
}
