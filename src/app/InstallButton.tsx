import { useState } from "react";
import { promptInstall, useInstall } from "./install";

/**
 * "Install app": the browser's own install prompt where there is one, or the
 * Share → Add to Home Screen steps on iPhone and iPad. Renders nothing when
 * the app is already installed or this browser can't install it.
 */
export default function InstallButton({ className = "ac-btn ac-btn-ghost ac-btn-sm", label = "Install app" }: { className?: string; label?: string }) {
  const kind = useInstall();
  const [help, setHelp] = useState(false);
  if (!kind) return null;
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => (kind === "prompt" ? void promptInstall() : setHelp(true))}
        title="Put StudyManor on your home screen, so it opens like an app"
      >
        <svg className="bt-install-ico" viewBox="0 0 20 20" width="16" height="16" aria-hidden>
          <path d="M10 3v9m0 0-3.5-3.5M10 12l3.5-3.5M4 14.5v1A1.5 1.5 0 0 0 5.5 17h9a1.5 1.5 0 0 0 1.5-1.5v-1" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {label}
      </button>
      {help && (
        <div className="ac-modal-wrap ac-auth-wrap" onClick={() => setHelp(false)}>
          <div
            className="ac-auth ac-confirm bt-install-help"
            role="dialog"
            aria-modal
            aria-labelledby="bt-install-title"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.key === "Escape" && setHelp(false)}
          >
            <h2 id="bt-install-title">Add StudyManor to your home screen</h2>
            <ol className="bt-install-steps">
              <li>
                Tap the <b>Share</b> button
                <svg viewBox="0 0 20 20" width="18" height="18" aria-label="(a square with an arrow pointing up)">
                  <path d="M10 2.5v10M6.5 6 10 2.5 13.5 6M6 9H5a1.5 1.5 0 0 0-1.5 1.5v6A1.5 1.5 0 0 0 5 18h10a1.5 1.5 0 0 0 1.5-1.5v-6A1.5 1.5 0 0 0 15 9h-1" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                in Safari's toolbar.
              </li>
              <li>
                Scroll down and choose <b>Add to Home Screen</b>.
              </li>
              <li>
                Tap <b>Add</b>. StudyManor now opens from its own icon, full screen.
              </li>
            </ol>
            <button className="ac-auth-primary" onClick={() => setHelp(false)} autoFocus>
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}
