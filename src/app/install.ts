/*
 * "Install Bibliotech" as an app on the home screen or desktop.
 *
 * Chrome, Edge and Android hand us an install prompt we can show from a button;
 * iPhone and iPad Safari have none, so there we explain the Share → "Add to Home
 * Screen" steps instead. Nothing is offered once the app is already installed.
 */
import { useEffect, useState } from "react";

type PromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

let deferred: PromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export function standalone() {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** iPhone, iPad (which reports itself as a Mac with touch) and iPod. */
export function isIOS() {
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as PromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    notify();
  });
}

export type InstallKind = "prompt" | "ios" | null;

/** How the app can be installed here: with the browser's own prompt, by the iOS steps, or not at all. */
export function useInstall() {
  const get = (): InstallKind => (standalone() ? null : deferred ? "prompt" : isIOS() ? "ios" : null);
  const [kind, setKind] = useState<InstallKind>(get);
  useEffect(() => {
    const l = () => setKind(get());
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return kind;
}

/** Shows the browser's install prompt; true if the reader installed it. */
export async function promptInstall() {
  if (!deferred) return false;
  const e = deferred;
  deferred = null;
  await e.prompt();
  const { outcome } = await e.userChoice;
  notify();
  return outcome === "accepted";
}

/** Saves the app's files on the device (production builds only), so later visits open fast. */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}
