import assert from "node:assert/strict";
import test from "node:test";
import Stripe from "stripe";
import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { handleWebhook, reconcile } from "../api/stripe-webhook";
import { billingAction, billingClient, catalog, handleBilling, lookup, monthlyPrice, sandbox, sandboxPriceId } from "../api/billing";

const uid = "sample-reader";
const origin = "http://localhost:5173";
const metadata = { studymanor_user: uid, plan: "studymanor_pro" };
function fixture() {
  const price = { id: sandboxPriceId, product: "prod_VqVrXzpbysFa8r", livemode: false, unit_amount: 499, currency: "eur", billing_scheme: "per_unit",
    recurring: { interval: "month", interval_count: 1, usage_type: "licensed" } };
  const customer = { id: "cus_test", email: `studymanor+${uid}@example.com`, metadata: { ...metadata }, livemode: false };
  const sub = { customer: customer.id, items: { data: [{ price }] }, latest_invoice: { status: "paid" }, status: "active", metadata: { ...metadata }, livemode: false, cancel_at: null as number | null };
  const subscriptions = [sub];
  const checkout: Stripe.Checkout.SessionCreateParams[] = [];
  const stub = {
    prices: { list: async () => ({ data: [price] }) },
    customers: { list: async () => ({ data: [customer] }) },
    subscriptions: { list: async ({ price, customer }: { price: string; customer: string }) => {
      assert.equal(price, sandboxPriceId); assert.equal(customer, "cus_test"); return { data: subscriptions };
    } },
    checkout: { sessions: {
      list: async () => ({ data: checkout.map(c => ({ ...c, url: "sandbox" })) }),
      create: async (params: Stripe.Checkout.SessionCreateParams) => { checkout.push(params); return { url: "sandbox" }; },
    } },
    billingPortal: {
      configurations: { retrieve: async (id: string) => ({ id, active: true, livemode: false, metadata: { plan: lookup },
        features: { subscription_cancel: { enabled: true, mode: "at_period_end" } } }) },
      sessions: { create: async () => ({ url: "portal" }) },
    },
  };
  return { stripe: stub as unknown as Stripe, price, sub, checkout, subscriptions, customer };
}

test("A missing key, live key or Vercel production cannot run sandbox billing", () => {
  assert.equal(sandbox({}), null);
  assert.equal(sandbox({ STRIPE_SECRET_KEY: "sk_live_invalid" }), null);
  assert.equal(sandbox({ STRIPE_SECRET_KEY: "sk_test_invalid", VERCEL_ENV: "production" }), null);
});

test("Checkout uses only the approved price and reuses an open session", async () => {
  const { stripe, price, subscriptions, checkout } = fixture();
  subscriptions.length = 0;
  await billingAction(stripe, uid, "checkout", origin);
  await billingAction(stripe, uid, "checkout", origin);
  assert.equal(checkout.length, 1);
  assert.deepEqual(checkout[0].line_items, [{ price: price.id, quantity: 1 }]);
  assert.deepEqual(checkout[0].subscription_data?.metadata, metadata);
  assert.equal(checkout[0].mode, "subscription");
  assert.equal(checkout[0].automatic_tax?.enabled, false);
  assert.equal(checkout[0].branding_settings?.display_name, "StudyManor");
  price.unit_amount = 500;
  await assert.rejects(monthlyPrice(stripe), /Unexpected/);
});

test("A paid subscription goes to the portal and keeps Pro until cancellation takes effect", async () => {
  const { stripe, sub } = fixture();
  sub.cancel_at = 2000000000;
  assert.deepEqual(await billingAction(stripe, uid, "status", origin), { pro: true, managed: true, endsAt: sub.cancel_at });
  assert.deepEqual(await billingAction(stripe, uid, "checkout", origin), { url: "portal" });
  sub.status = "past_due";
  assert.deepEqual(await billingAction(stripe, uid, "status", origin), { pro: false, managed: true, endsAt: null });
  sub.status = "canceled";
  assert.deepEqual(await billingAction(stripe, uid, "status", origin), { pro: false, managed: false, endsAt: null });
});

test("Other readers and unrelated subscriptions cannot unlock Pro", async () => {
  const { stripe, sub } = fixture();
  assert.deepEqual(await billingAction(stripe, "other", "status", origin), { pro: false, managed: false });
  sub.metadata.plan = "other";
  assert.deepEqual(await billingAction(stripe, uid, "status", origin), { pro: false, managed: false, endsAt: null });
});

test("The other test environment is rejected before looking up a reader", async () => {
  const { price, stripe } = fixture();
  price.id = "price_same_lookup_other_environment";
  let queried = false;
  Object.assign(stripe.customers, { list: () => { queried = true; } });
  await assert.rejects(billingAction(stripe, uid, "checkout", origin), /Unexpected Pro price/);
  assert.equal(queried, false);
});

test("An active subscription awaiting payment cannot grant Pro", async () => {
  const { sub, stripe } = fixture();
  sub.latest_invoice.status = "open";
  assert.deepEqual(await billingAction(stripe, uid, "status", origin), { pro: false, managed: true, endsAt: null });
});

test("Webhook authentication, replay, delayed payments and out-of-order cancellation", async () => {
  const { stripe, customer, sub } = fixture();
  const secret = randomBytes(32).toString("hex");
  const webhooks = new Stripe("sk_test_fixture").webhooks;
  Object.assign(stripe, { webhooks });
  const updates: string[] = [];
  Object.assign(stripe.customers, {
    retrieve: async () => customer,
    update: async (id: string, params: Stripe.CustomerUpdateParams) => {
      assert.equal(id, customer.id);
      Object.assign(customer.metadata, params.metadata);
      updates.push((customer.metadata as Stripe.Metadata).studymanor_access);
    },
  });
  async function send(type: string, payment = "paid", live = false, tamper = false) {
    const payload = JSON.stringify({ object: "event", type, livemode: live,
      data: { object: { customer: customer.id, mode: "subscription", payment_status: payment } } });
    const signature = webhooks.generateTestHeaderString({ payload, secret });
    const req = Object.assign(Readable.from([Buffer.from(payload + (tamper ? " " : ""))]),
      { method: "POST", headers: { "stripe-signature": signature } }) as unknown as IncomingMessage;
    const res = { statusCode: 0, end() {} } as unknown as ServerResponse;
    await handleWebhook(req, res, { STRIPE_WEBHOOK_SECRET: secret }, stripe);
    return res.statusCode;
  }
  assert.equal(await send("invoice.paid", "paid", false, true), 400);
  assert.equal(await send("invoice.paid", "paid", true), 400);
  assert.equal(await send("checkout.session.completed", "unpaid"), 200);
  assert.deepEqual(updates, []);
  assert.equal(await send("checkout.session.async_payment_succeeded"), 200);
  assert.equal(await send("invoice.paid"), 200);
  assert.deepEqual(updates, ["pro"]);
  sub.status = "past_due";
  assert.equal(await send("invoice.payment_failed"), 200);
  sub.status = "active";
  assert.equal(await send("invoice.paid"), 200);
  sub.status = "canceled";
  assert.equal(await send("customer.subscription.deleted"), 200);
  assert.equal(await send("checkout.session.completed"), 200);
  assert.deepEqual(updates, ["pro", "free", "pro", "free"]);
});

test("Only a verified Supabase session can open billing and choose its own plan", async t => {
  const { stripe, subscriptions, checkout } = fixture();
  const env = { VITE_SUPABASE_URL: "https://example.supabase.co", VITE_SUPABASE_ANON_KEY: "fixture" };
  let confirmed = false;
  const auth = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ id: uid, email_confirmed_at: confirmed ? "2026-01-01T00:00:00Z" : null }));
  async function request(action: string, from = origin, authorization = "Bearer fixture") {
    const req = { method: "POST", url: "/api/billing?action=" + action + "&uid=other",
      headers: { authorization, origin: from } } as IncomingMessage;
    let body;
    const res = { statusCode: 0, setHeader() {}, end(json: string) { body = JSON.parse(json); } } as unknown as ServerResponse;
    await handleBilling(req, res, env, stripe);
    return { status: res.statusCode, body };
  }
  assert.equal((await request("checkout", origin, "")).status, 401);
  assert.equal((await request("checkout", "https://example.com")).status, 403);
  assert.equal(auth.mock.callCount(), 0);
  assert.equal((await request("checkout")).status, 401);
  confirmed = true;
  assert.deepEqual((await request("status")).body, { pro: true, managed: true, endsAt: null });
  assert.deepEqual((await request("portal")).body, { url: "portal" });
  subscriptions.length = 0;
  assert.deepEqual((await request("checkout")).body, { url: "sandbox" });
  assert.equal(checkout[0].client_reference_id, uid);
  assert.equal(checkout[0].success_url, origin + "/?billing=return");
});

test("Only a complete production configuration accepts a restricted live key", () => {
  const env = { VERCEL_ENV: "production", STRIPE_SECRET_KEY: ["rk", "live", "fixture"].join("_"),
    STRIPE_WEBHOOK_SECRET: "whsec_fixture", STRIPE_PRICE_ID: "price_liveFixture",
    STRIPE_PRODUCT_ID: "prod_liveFixture", STRIPE_PORTAL_ID: "bpc_liveFixture" };
  assert.ok(billingClient(env));
  for (const field of Object.keys(env)) assert.equal(billingClient({ ...env, [field]: "" }), null);
  assert.equal(billingClient({ ...env, STRIPE_PRICE_ID: sandboxPriceId }), null);
  assert.equal(billingClient({ ...env, STRIPE_SECRET_KEY: "rk_test_fixture" }), null);
  assert.equal(billingClient({ ...env, VERCEL_ENV: "preview" }), null);
});

test("Live access is tied to the verified reader and current paid invoice", async () => {
  const c = catalog({ VERCEL_ENV: "production", STRIPE_PRICE_ID: "price_liveFixture",
    STRIPE_PRODUCT_ID: "prod_liveFixture", STRIPE_PORTAL_ID: "bpc_liveFixture" });
  const reader = "00000000-0000-4000-8000-000000000502";
  const { stripe, price, customer, sub } = fixture();
  Object.assign(price, { livemode: true, id: c.price, product: c.product });
  Object.assign(customer, { livemode: true, email: "reader@example.com" });
  customer.metadata.studymanor_user = sub.metadata.studymanor_user = reader;
  sub.livemode = true;
  const invoice = { id: "in_current", status: "paid", customer: customer.id,
    parent: { subscription_details: { subscription: "sub_current" } } };
  Object.assign(stripe.customers, {
    retrieve: async () => customer,
    update: async (_id: string, params: Stripe.CustomerUpdateParams) => Object.assign(customer.metadata, params.metadata),
  });
  Object.assign(stripe, {
    charges: { retrieve: async () => ({ customer: customer.id, payment_intent: "pi_test", refunded: true }) },
    invoicePayments: { list: async () => ({ data: [{ invoice }] }) },
    subscriptions: { list: async ({ expand }: { expand?: string[] }) => ({
      data: [{ ...sub, latest_invoice: expand ? invoice : invoice.id }],
    }) },
  });
  const status = () => billingAction(stripe, reader, "status", "https://www.studymanor.com", c, customer.email);
  assert.equal((await status()).pro, true);
  await assert.rejects(reconcile(stripe, { livemode: false } as Stripe.Event, c), /Wrong Stripe/);
  const event = { type: "charge.refunded", livemode: true, data: { object: { id: "ch_test" } } } as Stripe.Event;
  await reconcile(stripe, event, c);
  assert.equal((await status()).pro, false);
  invoice.id = "in_renewal";
  assert.equal((await status()).pro, true);
  await assert.rejects(monthlyPrice(stripe), /Unexpected/);
});
