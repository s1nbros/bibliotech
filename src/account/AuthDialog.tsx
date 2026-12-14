import { useEffect, useRef, useState, type FormEvent } from "react";
import { account, accountsEnabled } from "./service";

type Props = {
  initial: "login" | "signup";
  onClose: () => void;
  onSignedIn: () => void;
  onGuest: () => void;
};

export default function AuthDialog({ initial, onClose, onSignedIn, onGuest }: Props) {
  const [tab, setTab] = useState(initial);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, tab]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (tab === "login") {
        await account.signIn(email, password);
        onSignedIn();
      } else {
        const ready = await account.signUp(email, password, username, name);
        if (ready) onSignedIn();
        else setSent(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ac-modal-wrap" onClick={onClose}>
      <div className="ac-modal" role="dialog" aria-modal aria-label={tab === "login" ? "Log in" : "Sign up"} onClick={(e) => e.stopPropagation()}>
        <button className="ac-x" onClick={onClose} aria-label="Close">
          ×
        </button>
        <img className="ac-modal-logo" src="/assets/library/logo.png" alt="" />
        <h2>{tab === "login" ? "Welcome back" : "Get your library card"}</h2>
        <p className="ac-modal-sub">
          {tab === "login"
            ? "Log in to keep your streak, XP and friends on every device."
            : "Free. Your card keeps your daily streak, XP, gifts and friends."}
        </p>

        {!accountsEnabled ? (
          <div className="ac-note">
            <strong>Accounts aren't switched on for this site yet.</strong>
            <span>You can still use everything as a guest: your library card and streak are kept in this browser.</span>
            <button className="ac-btn ac-btn-primary" onClick={onGuest}>
              Continue as guest
            </button>
          </div>
        ) : sent ? (
          <div className="ac-note">
            <strong>Check your inbox</strong>
            <span>
              We sent a confirmation link to <b>{email}</b>. Open it, then log in here.
            </span>
            <button
              className="ac-btn ac-btn-primary"
              onClick={() => {
                setSent(false);
                setTab("login");
              }}
            >
              Go to log in
            </button>
          </div>
        ) : (
          <>
            <div className="ac-tabs" role="tablist">
              <button role="tab" aria-selected={tab === "login"} className={tab === "login" ? "is-on" : ""} onClick={() => setTab("login")}>
                Log in
              </button>
              <button role="tab" aria-selected={tab === "signup"} className={tab === "signup" ? "is-on" : ""} onClick={() => setTab("signup")}>
                Sign up
              </button>
            </div>
            <form className="ac-form" onSubmit={submit}>
              {tab === "signup" && (
                <>
                  <label>
                    <span>Your name</span>
                    <input ref={first} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ada Lovelace" maxLength={40} autoComplete="name" />
                  </label>
                  <label>
                    <span>Username</span>
                    <input
                      value={username}
                      onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
                      placeholder="ada_reads"
                      maxLength={20}
                      required
                      autoComplete="username"
                    />
                    <small>Friends can find you by it. 3–20 letters, numbers or _</small>
                  </label>
                </>
              )}
              <label>
                <span>Email</span>
                <input
                  ref={tab === "login" ? first : undefined}
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  required
                  autoComplete="email"
                />
              </label>
              <label>
                <span>Password</span>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={tab === "signup" ? "At least 6 characters" : "Your password"}
                  minLength={6}
                  required
                  autoComplete={tab === "signup" ? "new-password" : "current-password"}
                />
              </label>
              {error && (
                <p className="ac-error" role="alert">
                  {error}
                </p>
              )}
              <button className="ac-btn ac-btn-primary ac-btn-block" type="submit" disabled={busy}>
                {busy ? <span className="ac-spin" aria-hidden /> : null}
                {tab === "login" ? "Log in" : "Create my card"}
              </button>
            </form>
            <button className="ac-link" onClick={onGuest}>
              Or continue as a guest
            </button>
          </>
        )}
      </div>
    </div>
  );
}
