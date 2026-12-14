import { memo } from "react";
import { getStroke } from "perfect-freehand";
import type { Stroke } from "./types";
import { PAGE_H, PAGE_W } from "./importers";

export type InkTool = "pen" | "marker" | "eraser";
export type InkSettings = { tool: InkTool; penColor: string; markerColor: string; penSize: number; markerSize: number };

export const PEN_COLORS = [
  { color: "#1f1a16", name: "Ink black" },
  { color: "#22355e", name: "Navy" },
  { color: "#8b1e1e", name: "Oxblood" },
  { color: "#2f5a3c", name: "Bottle green" },
  { color: "#7a5418", name: "Sepia" },
];
export const MARKER_COLORS = [
  { color: "#f3d24f", name: "Yellow" },
  { color: "#9fd0a0", name: "Green" },
  { color: "#9cc0e8", name: "Blue" },
  { color: "#f0a3ae", name: "Pink" },
];
export const PEN_SIZES = [2, 3.5, 6];
export const MARKER_SIZES = [12, 20];

export const DEFAULT_INK: InkSettings = {
  tool: "pen",
  penColor: PEN_COLORS[0].color,
  markerColor: MARKER_COLORS[0].color,
  penSize: PEN_SIZES[1],
  markerSize: MARKER_SIZES[0],
};

/** Turns a stroke's points into the outline of a filled shape (thicker where the pen pressed harder). */
export function strokePath(s: Stroke, last = true): string {
  const pts: number[][] = [];
  for (let i = 0; i + 2 < s.pts.length; i += 3) pts.push([s.pts[i], s.pts[i + 1], s.pts[i + 2]]);
  const marker = s.tool === "marker";
  const outline = getStroke(pts, {
    size: s.size,
    thinning: marker ? 0 : s.sim ? 0.45 : 0.62,
    smoothing: 0.55,
    streamline: marker ? 0.6 : 0.42,
    simulatePressure: !marker && !!s.sim,
    start: { cap: true },
    end: { cap: true },
    last,
  });
  return svgPath(outline);
}

function svgPath(points: number[][]) {
  const n = points.length;
  if (n < 4) {
    if (!n) return "";
    // a dot
    const [x, y] = points[0];
    return `M${x.toFixed(1)},${y.toFixed(1)}m-1,0a1,1 0 1,0 2,0a1,1 0 1,0 -2,0`;
  }
  const f = (v: number) => v.toFixed(2);
  let a = points[0];
  let b = points[1];
  const c = points[2];
  let d = `M${f(a[0])},${f(a[1])} Q${f(b[0])},${f(b[1])} ${f((b[0] + c[0]) / 2)},${f((b[1] + c[1]) / 2)} T`;
  for (let i = 2; i < n - 1; i++) {
    a = points[i];
    b = points[i + 1];
    d += `${f((a[0] + b[0]) / 2)},${f((a[1] + b[1]) / 2)} `;
  }
  return d + "Z";
}

export function strokeStyle(s: Stroke) {
  return s.tool === "marker" ? { fill: s.color, opacity: 0.42 } : { fill: s.color };
}

/** Does the eraser at (x, y) with this radius touch the stroke? */
export function strokeHit(s: Stroke, x: number, y: number, r: number) {
  const rr = (r + s.size / 2) ** 2;
  for (let i = 0; i < s.pts.length; i += 3) {
    const dx = s.pts[i] - x;
    const dy = s.pts[i + 1] - y;
    if (dx * dx + dy * dy <= rr) return true;
  }
  return false;
}

/** The drawing on one page. The live stroke being drawn is added by the reader straight into the `.bt-ink-live` group. */
export const InkLayer = memo(function InkLayer({ pageId, strokes }: { pageId?: string; strokes?: Stroke[] }) {
  return (
    <svg className="bt-ink" data-ink={pageId} viewBox={`0 0 ${PAGE_W} ${PAGE_H}`} aria-hidden>
      <g className="bt-ink-marker">
        {strokes?.map((s, i) => (s.tool === "marker" ? <path key={strokeKey(s)} data-i={i} d={strokePath(s)} {...strokeStyle(s)} /> : null))}
      </g>
      <g>{strokes?.map((s, i) => (s.tool === "pen" ? <path key={strokeKey(s)} data-i={i} d={strokePath(s)} {...strokeStyle(s)} /> : null))}</g>
      <g className="bt-ink-live" />
    </svg>
  );
});

type BarProps = {
  ink: InkSettings;
  onChange: (next: InkSettings) => void;
  canUndo: boolean;
  onUndo: () => void;
  onClearPage: () => void;
  canClear: boolean;
  stylusOnly: boolean;
  onStylusOnly: (v: boolean) => void;
  stylusSeen: boolean;
};

/** The pen toolbar shown above the book while drawing. */
export function InkBar({ ink, onChange, canUndo, onUndo, onClearPage, canClear, stylusOnly, onStylusOnly, stylusSeen }: BarProps) {
  const set = (p: Partial<InkSettings>) => onChange({ ...ink, ...p });
  const colors = ink.tool === "marker" ? MARKER_COLORS : PEN_COLORS;
  const current = ink.tool === "marker" ? ink.markerColor : ink.penColor;
  const sizes = ink.tool === "marker" ? MARKER_SIZES : PEN_SIZES;
  const size = ink.tool === "marker" ? ink.markerSize : ink.penSize;
  return (
    <div className="rb ink-bar" role="toolbar" aria-label="Pen">
      <div className="rb-row">
        <div className="rb-group" aria-label="Tool">
          <ToolBtn on={ink.tool === "pen"} label="Pen" onClick={() => set({ tool: "pen" })}>
            <path d="M4 20l4-1 11-11-3-3L5 16l-1 4z" />
            <path d="M14 7l3 3" />
          </ToolBtn>
          <ToolBtn on={ink.tool === "marker"} label="Highlighter" onClick={() => set({ tool: "marker" })}>
            <path d="M9 15l-3 3h5l2-2" />
            <path d="M9 15l7-10 4 3-7 10z" />
            <path d="M4 21h16" strokeWidth="3" opacity=".45" />
          </ToolBtn>
          <ToolBtn on={ink.tool === "eraser"} label="Eraser" onClick={() => set({ tool: "eraser" })}>
            <path d="M8 20h12" />
            <path d="M5 15l9-9 5 5-8 8H8z" />
            <path d="M10 10l5 5" />
          </ToolBtn>
        </div>
        {ink.tool !== "eraser" && (
          <>
            <div className="rb-group" aria-label="Colour">
              {colors.map((c) => (
                <button
                  key={c.color}
                  type="button"
                  className={`ink-swatch ${current === c.color ? "is-on" : ""}`}
                  style={{ ["--c" as string]: c.color }}
                  title={c.name}
                  aria-label={c.name}
                  aria-pressed={current === c.color}
                  onClick={() => set(ink.tool === "marker" ? { markerColor: c.color } : { penColor: c.color })}
                />
              ))}
            </div>
            <div className="rb-group" aria-label="Thickness">
              {sizes.map((s, i) => (
                <button
                  key={s}
                  type="button"
                  className={`rb-btn ink-size ${size === s ? "is-on" : ""}`}
                  title={["Fine", "Medium", "Bold"][i] ?? "Wide"}
                  aria-label={`Thickness ${i + 1}`}
                  aria-pressed={size === s}
                  onClick={() => set(ink.tool === "marker" ? { markerSize: s } : { penSize: s })}
                >
                  <span style={{ width: Math.min(18, 3 + s * (ink.tool === "marker" ? 0.7 : 2)), height: Math.min(18, 3 + s * (ink.tool === "marker" ? 0.7 : 2)) }} />
                </button>
              ))}
            </div>
          </>
        )}
        <div className="rb-group" aria-label="Undo">
          <ToolBtn label="Undo (Ctrl+Z)" onClick={onUndo} disabled={!canUndo}>
            <path d="M9 14L4 9l5-5" />
            <path d="M4 9h10a6 6 0 010 12h-3" />
          </ToolBtn>
          <button type="button" className="rb-btn ink-clear" onClick={onClearPage} disabled={!canClear} title="Clear the drawing on the pages you can see">
            Clear
          </button>
        </div>
        {stylusSeen && (
          <label className="ink-stylus" title="Draw with the pencil only; fingers turn pages and zoom">
            <input type="checkbox" checked={stylusOnly} onChange={(e) => onStylusOnly(e.target.checked)} />
            Pencil only
          </label>
        )}
        <span className="rb-count ink-hint">Mouse, finger or stylus · pinch or Ctrl+scroll to zoom</span>
      </div>
    </div>
  );
}

function ToolBtn(props: { on?: boolean; label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      className={`rb-btn ${props.on ? "is-on" : ""}`}
      onClick={props.onClick}
      title={props.label}
      aria-label={props.label}
      aria-pressed={props.on}
      disabled={props.disabled}
    >
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {props.children}
      </svg>
    </button>
  );
}

/** A key that stays with a stroke when strokes before it are erased. */
function strokeKey(s: Stroke) {
  return `${s.tool}${s.pts.length}:${s.pts[0]?.toFixed(1)},${s.pts[1]?.toFixed(1)},${s.pts[s.pts.length - 3]?.toFixed(1)}`;
}
