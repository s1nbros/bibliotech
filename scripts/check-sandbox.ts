import { monthlyPrice, portalConfiguration, sandbox } from "../api/billing.js";

const stripe = sandbox(process.env);
if (!stripe) {
  console.error("Set STRIPE_SECRET_KEY in .env.local to the dedicated sandbox key. Live keys are disabled.");
  process.exitCode = 1;
} else {
  try {
    const price = await monthlyPrice(stripe);
    if (!price) throw new Error("Missing price");
    const config = await portalConfiguration(stripe);
    console.log("Verified sandbox price and portal", { price: price.id, portal: config.id });
    if (!process.env.STRIPE_WEBHOOK_SECRET) {
      console.error("Set STRIPE_WEBHOOK_SECRET for signed subscription updates.");
      process.exitCode = 1;
    }
  } catch (error) {
    console.error("Could not verify the dedicated Stripe sandbox.", error instanceof Error ? error.name : "");
    process.exitCode = 1;
  }
}
