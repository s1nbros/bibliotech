import { useCallback, useEffect, useRef, useState } from "react";
import { sb, type Reader } from "./service";
import { FREE, limitsFor } from "../library/limits";

type Status = { live?: boolean; pro: boolean; managed: boolean; endsAt?: number | null };
const free: Status = { pro: false, managed: false };

async function request(action: "checkout" | "portal" | "status", readerId: string) {
  const { data: { session } } = await (await sb()).auth.getSession();
  if (!session || session.user.id !== readerId) throw new Error("Please sign in again.");
  const response = await fetch("/api/billing?action=" + action, {
    method: "POST", headers: { Authorization: "Bearer " + session.access_token }, cache: "no-store",
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Billing is temporarily unavailable.");
  return result;
}

export function usePlan(reader: Reader | null) {
  const id = reader && !reader.guest ? reader.id : "";
  const [record, setRecord] = useState<{ id: string; status: Status }>();
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const version = useRef(0);
  const refresh = useCallback(async () => {
    const current = ++version.current;
    setError("");
    if (!id) { setRecord(undefined); setChecking(false); return false; }
    setChecking(true);
    try {
      const status = await request("status", id);
      if (current === version.current) setRecord({ id, status });
      return current === version.current && status.pro === true;
    } catch (e) {
      if (current === version.current) {
        setRecord(undefined);
        setError(e instanceof Error ? e.message : "Couldn’t check your plan.");
      }
      return false;
    } finally { if (current === version.current) setChecking(false); }
  }, [id]);
  useEffect(() => {
    void refresh();
    if (!id) return;
    const visible = () => { if (!document.hidden) void refresh(); };
    const timer = window.setInterval(visible, 5 * 60 * 1000);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("pageshow", visible);
    return () => {
      version.current++;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("pageshow", visible);
    };
  }, [refresh, id]);
  const status = record?.id === id ? record.status : free;
  useEffect(() => {
    if (!status.endsAt) return;
    const remaining = status.endsAt * 1000 - Date.now();
    if (remaining < 0 || remaining > 2147483000) return;
    const timer = window.setTimeout(() => void refresh(), remaining + 500);
    return () => window.clearTimeout(timer);
  }, [status.endsAt, refresh]);
  return { ...status, checking, error, refresh };
}

export type Plan = ReturnType<typeof usePlan>;
type Props = { reader: Reader; plan: Plan; shelves: number; onAuth: (tab: "login" | "signup") => void };
export function PlanCard({ reader, plan, shelves, onAuth }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pro = limitsFor(true, reader.gifts.includes("cases"));
  const manage = async () => {
    if (reader.guest) { onAuth("signup"); return; }
    setBusy(true);
    setError("");
    try {
      const { url } = await request(plan.managed ? "portal" : "checkout", reader.id);
      if (!url || !/^https:\/\/(checkout|billing)\.stripe\.com\//.test(url)) {
        await plan.refresh();
        throw new Error("Your plan may have changed. Please check and try again.");
      }
      window.location.assign(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t open Stripe.");
      setBusy(false);
    }
  };
  return <section className="ac-plan" aria-label="Your subscription">
    <div className="ac-plan-heading">
      <strong>StudyManor Pro</strong><span>€4.99 / month</span>
    </div>
    <p>{pro.shelves} bookshelves · {pro.books} books per shelf · Unlimited pages</p>
    <div className="ac-plan-current">
      <b>{plan.pro ? "Pro" : "Free"}</b> · {!plan.pro && shelves > FREE.shelves
        ? `${shelves} shelves kept · Free includes ${FREE.shelves}`
        : `${shelves} of ${plan.pro ? pro.shelves : FREE.shelves} shelves used`}
      {!plan.pro && <div>{FREE.books} books per shelf · {FREE.pages} pages per book</div>}
    </div>
    {plan.endsAt && plan.pro ? <p>Access ends {new Date(plan.endsAt * 1000).toLocaleDateString()}.</p> : null}
    {plan.managed && !plan.pro && <p>Check your payment status in Stripe to restore Pro.</p>}
    <button className="ac-btn ac-btn-primary ac-btn-block" disabled={busy || plan.checking || !!plan.error} onClick={() => void manage()}>
      {busy ? "Opening…" : plan.checking ? "Checking plan…" : reader.guest ? "Sign up for Pro" : plan.managed ? "Manage subscription" : plan.live ? "Upgrade to Pro · €4.99/month" : "Try Pro in Stripe sandbox"}
    </button>
    <small>{!plan.live && !reader.guest && !plan.error && !plan.checking && "Test mode · No real charges. "}{plan.endsAt ? "Renewal canceled." : "Renews monthly until canceled. Cancel in your profile."}</small>
    {(error || plan.error) && <div role="alert" className="ac-error">{error || plan.error}
      <button className="ac-btn ac-btn-ghost ac-btn-sm" onClick={() => { setError(""); void plan.refresh(); }}>Retry</button>
    </div>}
  </section>;
}
