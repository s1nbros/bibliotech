import { useEffect, useRef } from "react";
import { ARTWORKS, type ArtName } from "./scene/paintings";

/** A painting from the hall, seen up close, with its name and painter. */
export default function PaintingViewer({ name, assets, onClose }: { name: ArtName; assets: string; onClose: () => void }) {
  const art = ARTWORKS[name];
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div className="bt-art-veil" onClick={onClose}>
      <figure
        className="bt-art"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bt-art-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bt-art-frame">
          <img src={`${assets}/art-${name}.webp`} alt={`${art.title}, by ${art.painter}`} />
        </div>
        <figcaption className="bt-art-caption">
          <h2 id="bt-art-title">{art.title}</h2>
          <p className="bt-art-by">
            {art.painter}, {art.year}
          </p>
          <p className="bt-art-about">{art.about}</p>
          <p className="bt-art-note">Repainted in StudyManor's colours.</p>
        </figcaption>
        <button ref={closeRef} className="bt-art-close" onClick={onClose} aria-label="Close the painting">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
            <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </figure>
    </div>
  );
}
