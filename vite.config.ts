import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { handleBilling } from "./api/billing";
import { handleWebhook } from "./api/stripe-webhook";

/**
 * The 3D room's code is loaded on demand, so the browser only learns about it
 * once the main code has run. This hint in the page lets it start fetching the
 * room at the same moment as everything else.
 */
function preloadRoom(): Plugin {
  return {
    name: "bt-preload-room",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        const chunk = Object.values(ctx.bundle ?? {}).find((c) => c.type === "chunk" && c.name === "LibraryScene");
        if (!chunk) return [];
        return [{ tag: "link", attrs: { rel: "modulepreload", href: `/${chunk.fileName}` }, injectTo: "head" }];
      },
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), {
    name: "studymanor-local-billing",
    configureServer(server) {
      const env = { ...loadEnv(mode, process.cwd(), ["STRIPE_", "VITE_SUPABASE_"]), ...process.env };
      server.middlewares.use("/api/stripe-webhook", (req, res) => void handleWebhook(req, res, env));
      server.middlewares.use("/api/billing", (req, res) => void handleBilling(req, res, env));
    },
  }, preloadRoom()],
  // built code goes in /static, apart from the room's pictures in /assets
  build: { assetsDir: "static" },
}));
