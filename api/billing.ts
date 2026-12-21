import type { IncomingMessage, ServerResponse } from "node:http";
import Stripe from "stripe";
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "../src/account/config.js";

export const lookup = "studymanor_pro_eur_499_monthly_v1";
export const sandboxPriceId = "price_1UooqCIGnW2QhdcQNebKZS3l";
const productId = "prod_VqVrXzpbysFa8r";
const portalId = "bpc_1Uooo7IGnW2QhdcQxF62U5x3";
const plan = "studymanor_pro";
type Env = Record<string, string | undefined>;

export function sandbox(env: Env) {
  const key = env.STRIPE_SECRET_KEY?.trim();
  if (!key || !/^[sr]k_test_/.test(key) || env.VERCEL_ENV === "production") return null;
  return new Stripe(key, { maxNetworkRetries: 1, timeout: 10000 });
}

const testCatalog = { live: false, price: sandboxPriceId, product: productId, portal: portalId };
export type Catalog = typeof testCatalog;

export function catalog(env: Env): Catalog {
  if (env.VERCEL_ENV !== "production") return testCatalog;
  return { live: true, price: env.STRIPE_PRICE_ID ?? "", product: env.STRIPE_PRODUCT_ID ?? "",
    portal: env.STRIPE_PORTAL_ID ?? "" };
}

export function billingClient(env: Env) {
  const c = catalog(env);
  if (!c.live) return sandbox(env);
  const key = env.STRIPE_SECRET_KEY?.trim();
  if (!key?.startsWith("rk_live_") || !env.STRIPE_WEBHOOK_SECRET?.startsWith("whsec_") ||
      !c.price.startsWith("price_") || !c.product.startsWith("prod_") || !c.portal.startsWith("bpc_") ||
      c.price === sandboxPriceId || c.product === productId || c.portal === portalId) return null;
  return new Stripe(key, { maxNetworkRetries: 1, timeout: 10000 });
}

export async function monthlyPrice(stripe: Stripe, c = testCatalog) {
  const { data: [price] } = await stripe.prices.list({ lookup_keys: [lookup], active: true, limit: 1 });
  if (!price) return null;
  if (price.livemode !== c.live || price.id !== c.price || price.product !== c.product ||
      price.unit_amount !== 499 || price.currency !== "eur" ||
      price.recurring?.interval !== "month" || price.recurring.interval_count !== 1 ||
      price.recurring.usage_type !== "licensed" || price.billing_scheme !== "per_unit") {
    throw new Error("Unexpected Pro price");
  }
  return price;
}

export async function portalConfiguration(stripe: Stripe, c = testCatalog) {
  const config = await stripe.billingPortal.configurations.retrieve(c.portal);
  if (config.livemode !== c.live || !config.active || config.metadata?.plan !== lookup ||
      !config.features.subscription_cancel.enabled || config.features.subscription_cancel.mode !== "at_period_end") {
    throw new Error("Unexpected billing portal");
  }
  return config;
}

export async function subscriptionStatus(stripe: Stripe, customer: string, uid: string, c = testCatalog, flags: Stripe.Metadata = {}) {
  const subs = await stripe.subscriptions.list({
    customer, price: c.price, status: "all", limit: 100, expand: ["data.latest_invoice"],
  });
  const current = subs.data.filter(s => s.livemode === c.live && s.customer === customer &&
    s.metadata.studymanor_user === uid && s.metadata.plan === plan &&
    s.items.data.some(item => item.price.id === c.price) &&
    !["canceled", "incomplete_expired"].includes(s.status));
  let active = current.find(s => s.status === "active" && s.latest_invoice &&
    typeof s.latest_invoice !== "string" && s.latest_invoice.status === "paid");
  if (active && c.live && active.latest_invoice && typeof active.latest_invoice !== "string") {
    const invoice = active.latest_invoice;
    if (flags.studymanor_refunded === invoice.id || flags.studymanor_lost === invoice.id) active = undefined;
  }
  return {
    pro: !!active, managed: current.length > 0,
    endsAt: active?.cancel_at ?? (active?.cancel_at_period_end ? active.items.data[0]?.current_period_end : null),
  };
}

export function ownsCustomer(customer: Stripe.Customer, uid: string, c = testCatalog) {
  return customer.livemode === c.live && (c.live || customer.email === `studymanor+${uid}@example.com`) &&
    customer.metadata.studymanor_user === uid && customer.metadata.plan === plan;
}

// This sandbox uses reserved test emails. Never send a reader's real address
// to the sandbox or attach a portal to an unrelated Stripe customer.
export async function billingAction(stripe: Stripe, uid: string, action: string, origin: string, config = testCatalog, verifiedEmail?: string) {
  // The default test environment has the same lookup key. Check the dedicated
  // price before sending any reader identifier or creating any customer.
  const price = await monthlyPrice(stripe, config);
  if (!price) throw new Error("Missing price");
  const email = config.live ? verifiedEmail : `studymanor+${uid}@example.com`;
  if (!email || (config.live && !/^[0-9a-f-]{36}$/i.test(uid))) throw new Error("Missing verified reader");
  const metadata = { studymanor_user: uid, plan };
  const { data } = await stripe.customers.list({ email, limit: 100 });
  let customer = data.find(c => ownsCustomer(c, uid, config));
  if (!customer && config.live) {
    // A verified reader may have changed their login email since purchase.
    const matches = await stripe.customers.search({ query: `metadata['studymanor_user']:'${uid}' AND metadata['plan']:'${plan}'` });
    customer = matches.data.find(c => ownsCustomer(c, uid, config));
  }
  if (!customer && action === "checkout") {
    customer = await stripe.customers.create({ email, metadata }, { idempotencyKey: "sm-customer-" + uid });
  }
  if (!customer) return { pro: false, managed: false };

  const status = await subscriptionStatus(stripe, customer.id, uid, config, customer.metadata);
  if (action === "status") return status;

  if (status.managed) {
    const portal = await portalConfiguration(stripe, config);
    const session = await stripe.billingPortal.sessions.create({
      configuration: portal.id, customer: customer.id, return_url: origin + "/?billing=portal",
    });
    return { url: session.url };
  }
  if (action !== "checkout") return status;
  const open = await stripe.checkout.sessions.list({ customer: customer.id, status: "open", limit: 100 });
  const pending = open.data.find(s => s.mode === "subscription" && s.client_reference_id === uid &&
    s.metadata?.price === price.id && s.cancel_url === origin + "/?billing=cancel");
  if (pending?.url) return { url: pending.url };
  const session = await stripe.checkout.sessions.create({
    mode: "subscription", customer: customer.id, client_reference_id: uid,
    line_items: [{ price: price.id, quantity: 1 }],
    integration_identifier: "studymanor_pro_ilhijyiz",
    automatic_tax: { enabled: false },
    branding_settings: { display_name: "StudyManor", button_color: "#395840", background_color: "#fcf7ed" },
    subscription_data: { metadata, billing_mode: { type: "flexible" } }, metadata: { ...metadata, price: price.id },
    success_url: origin + "/?billing=return", cancel_url: origin + "/?billing=cancel",
  }, { idempotencyKey: `sm-checkout-${customer.id}-${price.id}-${origin}-${Math.floor(Date.now() / 60000)}` });
  return { url: session.url };
}

export async function handleBilling(req: IncomingMessage, res: ServerResponse, env: Env, stripe = billingClient(env)) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Type", "application/json");
  const reply = (code: number, body: object) => {
    res.statusCode = code;
    res.end(JSON.stringify(body));
  };
  if (req.method !== "POST") return reply(405, { error: "POST required" });
  const action = new URL(req.url ?? "/", "http://localhost").searchParams.get("action");
  if (!action || !["checkout", "status", "portal"].includes(action)) return reply(400, { error: "Invalid billing action" });
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
  if (!token) return reply(401, { error: "Sign in to manage your plan." });
  if (!stripe) return reply(503, { error: "Billing is temporarily unavailable." });
  const origin = req.headers.origin;
  const config = catalog(env);
  const local = !config.live && env.NODE_ENV !== "production" && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin ?? "");
  if (!origin || (!local && origin !== (config.live ? "https://www.studymanor.com" : env.STRIPE_RETURN_ORIGIN))) return reply(403, { error: "Unknown return address." });
  try {
    const client = createClient(env.VITE_SUPABASE_URL || SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY || SUPABASE_PUBLISHABLE_KEY,
      { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const { data: { user }, error } = await client.auth.getUser(token);
    if (error || !user?.email_confirmed_at) return reply(401, { error: "Sign in with a verified email first." });
    const result = await billingAction(stripe, user.id, action, origin, config, user.email);
    return reply(200, config.live ? { ...result, live: true } : result);
  } catch {
    return reply(502, { error: "Stripe couldn’t check your plan. Please try again." });
  }
}

export default function billing(req: IncomingMessage, res: ServerResponse) {
  return handleBilling(req, res, process.env);
}
