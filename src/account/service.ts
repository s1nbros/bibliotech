import type { SupabaseClient } from "@supabase/supabase-js";
import { GIFTS, addDays, today, visitXp, type GiftId } from "./gifts";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./config";

/* ------------------------------------------------------------------ */
/* Readers, library cards, streaks and friends.                        */
/*                                                                     */
/* With a Supabase project configured (src/account/config.ts, or      */
/* VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY), readers sign up      */
/* with an email or Google, and their card, streak,                    */
/* XP, gifts and friends live online. Without one, or before signing   */
/* in, a guest card is kept in this browser.                           */
/* ------------------------------------------------------------------ */

export type Reader = {
  id: string;
  guest: boolean;
  username: string;
  displayName: string;
  email?: string;
  cardNo: string;
  xp: number;
  spent: number;
  streak: number;
  bestStreak: number;
  lastVisit: string | null;
  gifts: GiftId[];
  /** Days checked in, most recent first (the last ten weeks or so). */
  visits: string[];
  joined: string;
};

export type Friend = {
  id: string;
  username: string;
  displayName: string;
  cardNo: string;
  xp: number;
  streak: number;
  bestStreak: number;
  lastVisit: string | null;
  status: "friend" | "incoming" | "outgoing";
};

/** A friend who is studying right now. */
export type Studying = { id: string; username: string; displayName: string; since: string; subject: string };

export type ScanResult = { already: boolean; gained: number; streak: number };

const URL_ = ((import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || SUPABASE_URL.trim()).replace(/\/+$/, "");
const KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || SUPABASE_PUBLISHABLE_KEY.trim();

/* What a sign-in link (Google, a confirmation or a password reset email)
   brought back in the address. Read once, before the client tidies the
   address away. */
function readReturn() {
  if (typeof window === "undefined") return { recovery: false, error: null as string | null };
  const q = new URLSearchParams(window.location.search);
  const h = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const get = (k: string) => h.get(k) ?? q.get(k);
  const raw = get("error_description") ?? get("error");
  const error = raw ? raw.replace(/\+/g, " ") : null;
  if (error) {
    // nothing for the client to pick up: clear the error out of the address
    const url = new URL(window.location.href);
    ["error", "error_code", "error_description", "sb"].forEach((k) => url.searchParams.delete(k));
    window.history.replaceState(null, "", url.pathname + url.search);
  }
  return { recovery: get("type") === "recovery", error };
}
const returned = readReturn();

/** Whether accounts are switched on for this site. */
export const accountsEnabled = Boolean(URL_ && KEY);

let client: Promise<SupabaseClient> | null = null;
/** The Supabase client, loaded only when accounts are switched on (it is a large download). */
export function sb() {
  if (!accountsEnabled) return Promise.reject(new Error("Accounts aren't switched on for this site yet."));
  client ??= import("@supabase/supabase-js").then(({ createClient }) =>
    createClient(URL_!, KEY!, { auth: { persistSession: true, autoRefreshToken: true } }),
  );
  return client;
}

async function authSettings() {
  const response = await fetch(`${URL_}/auth/v1/settings`, { headers: { apikey: KEY }, cache: "no-store" });
  if (!response.ok) throw new Error("Can't reach the library's server. Try again.");
  return response.json() as Promise<{ external?: Record<string, boolean>; mailer_autoconfirm?: boolean }>;
}

let google: Promise<boolean> | null = null;
/** Whether Google sign-in is switched on in the Supabase project (assumed so if the check itself fails). */
function googleEnabled() {
  google ??= authSettings()
    .then((s) => s.external?.google ?? true)
    .catch(() => true);
  return google;
}

/** A streak only counts while it is unbroken: the last visit was today or yesterday. */
export function liveStreak(r: { streak: number; lastVisit: string | null }) {
  if (!r.lastVisit) return 0;
  return r.lastVisit >= addDays(today(), -1) ? r.streak : 0;
}

export function balance(r: Reader) {
  return r.xp - r.spent;
}

/** Postgres and auth errors, in words a reader can act on. */
function friendly(e: unknown): Error {
  const msg = (e as { message?: string })?.message ?? String(e);
  if (/invalid login credentials/i.test(msg)) return new Error("That email and password don't match an account.");
  if (/error sending confirmation email/i.test(msg)) return new Error("We couldn't send your confirmation link. Try again later.");
  if (/already registered/i.test(msg)) return new Error("There is already an account with that email. Log in instead.");
  if (/password should be at least/i.test(msg)) return new Error("The password needs at least 6 characters.");
  if (/provider is not enabled|unsupported provider/i.test(msg)) return new Error("Google sign-in isn't switched on for this library yet. Use your email for now.");
  if (/user not found/i.test(msg)) return new Error("There is no account with that email.");
  if (/same.*password|new password should be different/i.test(msg)) return new Error("Choose a password you haven't used here before.");
  if (/access_denied|cancel/i.test(msg)) return new Error("Google sign-in was cancelled.");
  if (/link is invalid|has expired|otp_expired/i.test(msg)) return new Error("That link has expired. Ask for a new one.");
  if (/rate limit/i.test(msg)) return new Error("Too many tries. Wait a minute and try again.");
  if (/failed to fetch|network/i.test(msg)) return new Error("Can't reach the library's server. Check your connection.");
  return new Error(msg.replace(/^.*?exception:\s*/i, ""));
}

/** The study-together functions aren't in the database yet (together.sql not run). */
export class TogetherMissing extends Error {}
function togetherError(e: { message?: string; code?: string }) {
  if (e.code === "PGRST202" || e.code === "42883" || /could not find the function|does not exist/i.test(e.message ?? "")) {
    return new TogetherMissing("Study together isn't set up on the server yet.");
  }
  return friendly(e);
}

/* ------------------------------------------------------------------ */
/* Guest card, kept in this browser                                    */
/* ------------------------------------------------------------------ */

const GUEST_KEY = "bt-guest-card";

function newCardNo() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const part = () => Array.from({ length: 4 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
  return `BT-${part()}-${part()}`;
}

function loadGuest(): Reader {
  try {
    const raw = localStorage.getItem(GUEST_KEY);
    if (raw) return { ...(JSON.parse(raw) as Reader), guest: true };
  } catch {
    /* private mode or a damaged record: start a fresh card */
  }
  const g: Reader = {
    id: "guest",
    guest: true,
    username: "guest",
    displayName: "Guest reader",
    cardNo: newCardNo(),
    xp: 0,
    spent: 0,
    streak: 0,
    bestStreak: 0,
    lastVisit: null,
    gifts: [],
    visits: [],
    joined: today(),
  };
  saveGuest(g);
  return g;
}

function saveGuest(g: Reader) {
  try {
    localStorage.setItem(GUEST_KEY, JSON.stringify(g));
  } catch {
    /* nothing to be done in private mode */
  }
}

/* ------------------------------------------------------------------ */
/* The service                                                         */
/* ------------------------------------------------------------------ */

async function onlineReader(): Promise<Reader | null> {
  const { data } = await (await sb()).auth.getSession();
  const user = data.session?.user;
  if (!user) return null;
  const since = addDays(today(), -84);
  const [p, g, v] = await Promise.all([
    (await sb()).from("profiles").select("*").eq("id", user.id).maybeSingle(),
    (await sb()).from("gifts").select("gift").eq("user_id", user.id),
    (await sb()).from("visits").select("day").eq("user_id", user.id).gte("day", since).order("day", { ascending: false }),
  ]);
  if (p.error) throw friendly(p.error);
  const row = p.data as Record<string, unknown> | null;
  if (!row) return null;
  return {
    id: user.id,
    guest: false,
    email: user.email,
    username: row.username as string,
    displayName: (row.display_name as string) || (row.username as string),
    cardNo: row.card_no as string,
    xp: row.xp as number,
    spent: row.spent as number,
    streak: row.streak as number,
    bestStreak: row.best_streak as number,
    lastVisit: (row.last_visit as string | null) ?? null,
    gifts: ((g.data ?? []) as { gift: GiftId }[]).map((x) => x.gift),
    visits: ((v.data ?? []) as { day: string }[]).map((x) => x.day),
    joined: String(row.created_at ?? "").slice(0, 10),
  };
}

export const account = {
  /** The signed-in reader, or this browser's guest card. */
  async reader(): Promise<Reader> {
    if (accountsEnabled) {
      try {
        const r = await onlineReader();
        if (r) return r;
      } catch (e) {
        console.warn("Could not load the account", e);
      }
    }
    return loadGuest();
  },

  /** Whether this visit came from a password reset email, and any error a sign-in link brought back. Asked once. */
  takeReturn() {
    const r = { ...returned };
    returned.recovery = false;
    returned.error = null;
    if (r.error) r.error = friendly(new Error(r.error)).message;
    return r;
  },

  onAuthChange(cb: (event: string) => void) {
    if (!accountsEnabled) return () => undefined;
    let stop = false;
    let unsubscribe = () => undefined as void;
    void sb().then((c) => {
      if (stop) return;
      const { data } = c.auth.onAuthStateChange((event) => {
        if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED" || event === "PASSWORD_RECOVERY") cb(event);
      });
      unsubscribe = () => data.subscription.unsubscribe();
    });
    return () => {
      stop = true;
      unsubscribe();
    };
  },

  async usernameFree(username: string) {
    const { data, error } = await (await sb()).rpc("username_available", { p_username: username });
    if (error) throw friendly(error);
    return Boolean(data);
  },

  // Supabase enforces confirmation. Avoid creating accounts if the project is misconfigured.
  async signUp(email: string, password: string, username: string, displayName: string) {
    const u = username.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(u)) throw new Error("Usernames are 3–20 letters, numbers or underscores.");
    const settings = await authSettings().catch(() => null);
    if (settings?.mailer_autoconfirm !== false) {
      throw new Error("Email signup is temporarily unavailable. Try again later or continue with Google.");
    }
    if (!(await account.usernameFree(u))) throw new Error("That username is taken. Try another.");
    const client = await sb();
    const { data, error } = await client.auth.signUp({
      email: email.trim(),
      password,
      options: { data: { username: u, display_name: displayName.trim() || u }, emailRedirectTo: window.location.origin },
    });
    if (error) throw friendly(error);
    if (data.session) {
      await client.auth.signOut({ scope: "local" });
      throw new Error("Email verification is unavailable. Please try again later.");
    }
  },

  async resendConfirmation(email: string) {
    const { error } = await (await sb()).auth.resend({
      type: "signup",
      email: email.trim(),
      options: { emailRedirectTo: window.location.origin },
    });
    if (error) throw friendly(error);
  },

  async signIn(email: string, password: string) {
    const { error } = await (await sb()).auth.signInWithPassword({ email: email.trim(), password });
    if (error?.code === "email_not_confirmed") return "unconfirmed";
    if (error) throw friendly(error);
    return "signed-in";
  },

  /** Leaves for Google's sign-in page; Google sends the reader back here, signed in. */
  async signInWithGoogle() {
    // without Google switched on in Supabase the browser would land on a bare error page: say so here instead
    if (!(await googleEnabled())) throw new Error("Google sign-in isn't switched on for this library yet. Use your email for now.");
    const { error } = await (await sb()).auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin + window.location.pathname, queryParams: { prompt: "select_account" } },
    });
    if (error) throw friendly(error);
  },

  async sendPasswordReset(email: string) {
    const { error } = await (await sb()).auth.resetPasswordForEmail(email.trim(), {
      redirectTo: window.location.origin + window.location.pathname,
    });
    if (error) throw friendly(error);
  },

  async setPassword(password: string) {
    const { error } = await (await sb()).auth.updateUser({ password });
    if (error) throw friendly(error);
  },

  async signOut() {
    if (accountsEnabled) await (await sb()).auth.signOut();
  },

  async scan(r: Reader): Promise<ScanResult> {
    const day = today();
    if (!r.guest) {
      const { data, error } = await (await sb()).rpc("scan_ticket", { p_today: day });
      if (error) throw friendly(error);
      return data as ScanResult;
    }
    const g = loadGuest();
    if (g.lastVisit && g.lastVisit >= day) return { already: true, gained: 0, streak: g.streak };
    const streak = g.lastVisit === addDays(day, -1) ? g.streak + 1 : 1;
    const gained = visitXp(streak, g.lastVisit === null);
    const next: Reader = {
      ...g,
      streak,
      bestStreak: Math.max(g.bestStreak, streak),
      lastVisit: day,
      xp: g.xp + gained,
      visits: [day, ...g.visits].slice(0, 120),
    };
    saveGuest(next);
    return { already: false, gained, streak };
  },

  async buy(r: Reader, gift: GiftId) {
    const item = GIFTS.find((x) => x.id === gift);
    if (!item) throw new Error("There is no such gift.");
    if (!r.guest) {
      const { error } = await (await sb()).rpc("buy_gift", { p_gift: gift });
      if (error) throw friendly(error);
      return;
    }
    const g = loadGuest();
    if (g.gifts.includes(gift)) throw new Error("You already have this gift.");
    if (g.xp - g.spent < item.cost) throw new Error("Not enough XP yet.");
    saveGuest({ ...g, spent: g.spent + item.cost, gifts: [...g.gifts, gift] });
  },

  async setDisplayName(r: Reader, name: string) {
    const n = name.trim().slice(0, 40);
    if (!n) return;
    if (r.guest) {
      saveGuest({ ...loadGuest(), displayName: n });
      return;
    }
    const { error } = await (await sb()).rpc("set_display_name", { p_name: n });
    if (error) throw friendly(error);
  },

  async friends(): Promise<Friend[]> {
    const { data, error } = await (await sb()).rpc("my_friends");
    if (error) throw friendly(error);
    return ((data ?? []) as Record<string, unknown>[]).map((f) => ({
      id: f.id as string,
      username: f.username as string,
      displayName: (f.display_name as string) || (f.username as string),
      cardNo: f.card_no as string,
      xp: f.xp as number,
      streak: f.streak as number,
      bestStreak: f.best_streak as number,
      lastVisit: (f.last_visit as string | null) ?? null,
      status: f.status as Friend["status"],
    }));
  },

  /** By username or library card number. Resolves to "sent" or "friends". */
  async requestFriend(handle: string): Promise<"sent" | "friends"> {
    const { data, error } = await (await sb()).rpc("request_friend", { p_handle: handle.trim() });
    if (error) throw friendly(error);
    return data as "sent" | "friends";
  },

  async respondFriend(id: string, accept: boolean) {
    const { error } = await (await sb()).rpc("respond_friend", { p_other: id, p_accept: accept });
    if (error) throw friendly(error);
  },

  /* Study together (supabase/together.sql). These throw "missing" when that file hasn't been run yet. */
  async studyPing(subject: string) {
    const { error } = await (await sb()).rpc("study_ping", { p_subject: subject.slice(0, 60) });
    if (error) throw togetherError(error);
  },

  async studyStop() {
    const { error } = await (await sb()).rpc("study_stop");
    if (error) throw togetherError(error);
  },

  async friendsStudying(): Promise<Studying[]> {
    const { data, error } = await (await sb()).rpc("friends_studying");
    if (error) throw togetherError(error);
    return ((data ?? []) as Record<string, unknown>[]).map((f) => ({
      id: f.id as string,
      username: f.username as string,
      displayName: (f.display_name as string) || (f.username as string),
      since: f.since as string,
      subject: (f.subject as string) ?? "",
    }));
  },

  async removeFriend(id: string) {
    const { error } = await (await sb()).rpc("remove_friend", { p_other: id });
    if (error) throw friendly(error);
  },
};
