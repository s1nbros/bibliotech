import { useEffect, useRef, useState } from "react";
import { startRadio } from "./radio";

const key = "bt-radio-volume";

// Keep the audio graph in LibraryApp when the controls move into the reader.
export function useStudyRadio(enabled: boolean) {
  const audio = useRef<ReturnType<typeof startRadio> | null>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState(false);
  const [volume, setVolume] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(key) ?? 35);
      if (saved >= 0 && saved <= 100) return saved;
    } catch { /* Storage is optional. */ }
    return 35;
  });
  const stop = () => {
    audio.current?.stop();
    audio.current = null;
    setPlaying(false);
  };
  useEffect(() => {
    if (!enabled) stop();
    return () => { audio.current?.stop(); audio.current = null; };
  }, [enabled]);
  async function toggle() {
    if (audio.current) return stop();
    setError(false);
    try {
      const station = startRadio(volume);
      audio.current = station;
      setPlaying(true);
      try {
        await station.ready;
      } catch {
        if (audio.current === station) { stop(); setError(true); }
      }
    } catch { setError(true); }
  }
  return (
    <div className="ac-chip bt-radio" role="group" aria-label="Lo-fi study radio">
      <button onClick={toggle} aria-label={playing ? "Stop lo-fi radio" : "Play lo-fi radio"} title={playing ? "Stop lo-fi radio" : "Play lo-fi radio"}>
        <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
          <circle cx="12" cy="12" r="11" fill="currentColor" />
          <path fill="#291f13" d={playing ? "M8 7h3v10H8zm5 0h3v10h-3z" : "M9 6.5 18 12l-9 5.5Z"} />
        </svg>
        <span>Lo-fi radio</span>
      </button>
      <input type="range" min="0" max="100" value={volume} aria-label="Radio volume" aria-valuetext={volume + "%"}
        title={volume + "%"} onChange={(e) => {
          const value = Number(e.target.value);
          setVolume(value);
          audio.current?.level(value);
          try { localStorage.setItem(key, String(value)); } catch { /* Private mode. */ }
        }} />
      {error && <small role="alert">Audio unavailable</small>}
    </div>
  );
}
