import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { handleBilling } from "./api/billing";
import { handleWebhook } from "./api/stripe-webhook";

export default defineConfig(({ mode }) => ({
  plugins: [react(), {
    name: "studymanor-local-billing",
    configureServer(server) {
      const env = { ...loadEnv(mode, process.cwd(), ["STRIPE_", "VITE_SUPABASE_"]), ...process.env };
      server.middlewares.use("/api/stripe-webhook", (req, res) => void handleWebhook(req, res, env));
      server.middlewares.use("/api/billing", (req, res) => void handleBilling(req, res, env));
    },
  }],
}));
