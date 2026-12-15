import { useEffect, useRef, useState, type FormEvent } from "react";
import { account, accountsEnabled } from "./service";

type View = "login" | "signup" | "forgot" | "reset";

type Props = {
  initial: "login" | "signup" | "reset";
  /** An error a sign-in link brought back (Google cancelled, an expired email link). */
  notice?: string | null;
  onClose: () => void;
  onSignedIn: () => void;
  onGuest: () => void;
};

const TITLES: Record<View, { title: string; sub: string }> = {
  login: { title: "Welcome back", sub: "Log in to pick up your streak, XP and friends on any device." },
  signup: { title: "Get your library card", sub: "Free. Your card keeps your daily streak, XP, gifts and friends." },
  forgot: { title: "Reset your password", sub: "We'll email you a link to choose a new one." },
  reset: { title: "Choose a new password", sub: "Then you're back in." },
};

/** Google's "G", in its own colours, as its sign-in guidelines ask. */
function GoogleG() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

export default function AuthDialog({ initial, notice, onClose, onSignedIn, onGuest }: Props) {
  const [view, setView] = useState<View>(initial);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [username, setUsername] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<"form" | "google" | null>(null);
  const [error, setError] = useState<string | null>(notice ?? null);
  const [sent, setSent] = useState<"confirm" | "reset" | null>(null);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // on phones the keyboard would cover half the card: only jump to the first field with a mouse
    if (window.matchMedia("(pointer: fine)").matches) first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, view]);

  const go = (v: View) => {
    setView(v);
    setError(null);
    setSent(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy("form");
    try {
      if (view === "login") {
        await account.signIn(email, password);
        onSignedIn();
      } else if (view === "signup") {
        const ready = await account.signUp(email, password, username, name);
        if (ready) onSignedIn();
        else setSent("confirm");
      } else if (view === "forgot") {
        await account.sendPasswordReset(email);
        setSent("reset");
      } else {
        await account.setPassword(password);
        onSignedIn();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const google = async () => {
    setError(null);
    setBusy("google");
    try {
      await account.signInWithGoogle();
      // the browser is on its way to Google now; keep the button busy until it leaves
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't reach Google. Try again.");
      setBusy(null);
    }
  };

  const { title, sub } = TITLES[view];
  const withGoogle = view === "login" || view === "signup";
  const asksEmail = view !== "reset";
  const asksPassword = view !== "forgot";

  return (
    <div className="ac-modal-wrap ac-slip-wrap" onClick={onClose}>
      <div className="ac-slip" role="dialog" aria-modal aria-labelledby="ac-slip-title" onClick={(e) => e.stopPropagation()}>
        <div className="ac-slip-head">
          <span className="ac-slip-mark">
            <img src="/assets/library/logo.png" alt="" />
            Bibliotech
          </span>
          <button className="ac-slip-x" onClick={onClose} aria-label="Close">
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
              <path d="M2 2l10 10M12 2L2 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="ac-slip-body">
          <h2 id="ac-slip-title">{sent === "confirm" ? "Check your inbox" : sent === "reset" ? "Link on its way" : title}</h2>

          {!accountsEnabled ? (
            <div className="ac-slip-note">
              <p>Accounts aren't switched on for this library yet.</p>
              <p>You can still use everything as a guest: your card and streak are kept in this browser.</p>
              <button className="ac-slip-go" onClick={onGuest}>
                Continue as guest
              </button>
            </div>
          ) : sent ? (
            <div className="ac-slip-note">
              <p>
                {sent === "confirm" ? "We sent a confirmation link to " : "We sent a password reset link to "}
                <b>{email.trim()}</b>.
              </p>
              <p>{sent === "confirm" ? "Open it on this device and you'll be signed in." : "Open it on this device to choose a new password."}</p>
              <button className="ac-slip-go" onClick={() => go("login")}>
                Back to log in
              </button>
            </div>
          ) : (
            <>
              <p className="ac-slip-sub">{sub}</p>

              {withGoogle && (
                <>
                  <button className="ac-google" type="button" onClick={() => void google()} disabled={busy !== null}>
                    {busy === "google" ? <span className="ac-slip-spin" aria-hidden /> : <GoogleG />}
                    {view === "signup" ? "Sign up with Google" : "Log in with Google"}
                  </button>
                  <div className="ac-slip-or" role="separator">
                    <span>or with your email</span>
                  </div>
                </>
              )}

              <form className="ac-slip-form" onSubmit={submit}>
                {view === "signup" && (
                  <>
                    <label className="ac-line">
                      <span>Your name</span>
                      <input ref={first} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ada Lovelace" maxLength={40} autoComplete="name" />
                    </label>
                    <label className="ac-line">
                      <span>Username</span>
                      <input
                        value={username}
                        onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
                        placeholder="ada_reads"
                        maxLength={20}
                        minLength={3}
                        required
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        autoComplete="username"
                      />
                      <small>How friends find you: 3 to 20 letters, numbers or _</small>
                    </label>
                  </>
                )}
                {asksEmail && (
                  <label className="ac-line">
                    <span>Email</span>
                    <input
                      ref={view === "signup" ? undefined : first}
                      type="email"
                      inputMode="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      required
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      autoComplete="email"
                    />
                  </label>
                )}
                {asksPassword && (
                  <label className="ac-line">
                    <span>{view === "reset" ? "New password" : "Password"}</span>
                    <span className="ac-line-field">
                      <input
                        ref={view === "reset" ? first : undefined}
                        type={showPassword ? "text" : "password"}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={view === "login" ? "Your password" : "At least 6 characters"}
                        minLength={6}
                        required
                        autoComplete={view === "login" ? "current-password" : "new-password"}
                      />
                      <button
                        type="button"
                        className="ac-line-show"
                        aria-pressed={showPassword}
                        onClick={() => setShowPassword((v) => !v)}
                      >
                        {showPassword ? "Hide" : "Show"}
                      </button>
                    </span>
                  </label>
                )}
                {view === "login" && (
                  <button type="button" className="ac-slip-text ac-slip-forgot" onClick={() => go("forgot")}>
                    Forgot your password?
                  </button>
                )}

                {error && (
                  <p className="ac-slip-error" role="alert">
                    {error}
                  </p>
                )}

                <button className="ac-slip-go" type="submit" disabled={busy !== null}>
                  {busy === "form" ? <span className="ac-slip-spin" aria-hidden /> : null}
                  {view === "login" ? "Log in" : view === "signup" ? "Create my card" : view === "forgot" ? "Email me a link" : "Save password"}
                </button>
              </form>

              <div className="ac-slip-foot">
                {view === "login" && (
                  <p>
                    New here?{" "}
                    <button className="ac-slip-text" onClick={() => go("signup")}>
                      Get a library card
                    </button>
                  </p>
                )}
                {view === "signup" && (
                  <p>
                    Already have a card?{" "}
                    <button className="ac-slip-text" onClick={() => go("login")}>
                      Log in
                    </button>
                  </p>
                )}
                {view === "forgot" && (
                  <p>
                    <button className="ac-slip-text" onClick={() => go("login")}>
                      Back to log in
                    </button>
                  </p>
                )}
                {withGoogle && (
                  <p>
                    <button className="ac-slip-text ac-slip-quiet" onClick={onGuest}>
                      Continue as a guest instead
                    </button>
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
