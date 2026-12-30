import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { monthlyPrice, sandbox } from "../api/billing.js";

const stripe = sandbox(process.env);
const key = process.env.STRIPE_SECRET_KEY?.trim();
const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
const port = process.env.STUDYMANOR_PORT || "5173";
if (!stripe || !key || !secret || !/^\d{1,5}$/.test(port)) throw new Error("Check the sandbox configuration.");
const local = join(homedir(), ".local", "bin", "stripe");
const cli = existsSync(local) ? local : "stripe";
const env: NodeJS.ProcessEnv = { ...process.env, STRIPE_API_KEY: key };
delete env.STRIPE_SECRET_KEY;
delete env.STRIPE_WEBHOOK_SECRET;
const args = ["listen", "--events-from", "@self"];
const events = [
  "checkout.session.completed", "checkout.session.async_payment_succeeded",
  "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted",
  "customer.subscription.paused", "customer.subscription.resumed", "invoice.paid", "invoice.payment_failed",
];
let verified = false;
try { verified = !!await monthlyPrice(stripe); } catch { /* No credentials in errors. */ }
if (!verified) throw new Error("Could not verify the dedicated Stripe sandbox.");
const check = spawnSync(cli, [...args, "--print-secret"], { env, encoding: "utf8", timeout: 30000 });
if (check.status !== 0 || check.stdout.trim() !== secret) {
  throw new Error("Check Stripe CLI access and the local webhook signing secret.");
}
const destination = `http://127.0.0.1:${port}/api/stripe-webhook`;
const child = spawn(cli, [...args, "--events", events.join(","), "--forward-to", destination],
  { env, stdio: ["ignore", "pipe", "pipe"] });
for (const stream of [child.stdout, child.stderr]) {
  createInterface({ input: stream }).on("line", line => {
    // The CLI prints the signing secret in its startup message.
    if (line.includes("Ready!")) console.log("Stripe sandbox listening at", destination);
    else if (line.includes("-->") || line.includes("<--") || /error|failed/i.test(line)) {
      console.log(line.replace(/[\w-]{20,}/g, "[redacted]"));
    }
  });
}
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));
child.on("exit", code => { process.exitCode = code ?? 0; });
