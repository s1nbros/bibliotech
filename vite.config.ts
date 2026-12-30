import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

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

export default defineConfig({
  plugins: [react(), preloadRoom()],
});
