import type { Reader } from "./service";
import { levelFor } from "./gifts";

/* Code 39: nine elements per character (bar, space, bar...), three of them wide. */
const CODE39: Record<string, string> = {
  "0": "000110100", "1": "100100001", "2": "001100001", "3": "101100000", "4": "000110001",
  "5": "100110000", "6": "001110000", "7": "000100101", "8": "100100100", "9": "001100100",
  A: "100001001", B: "001001001", C: "101001000", D: "000011001", E: "100011000",
  F: "001011000", G: "000001101", H: "100001100", I: "001001100", J: "000011100",
  K: "100000011", L: "001000011", M: "101000010", N: "000010011", O: "100010010",
  P: "001010010", Q: "000000111", R: "100000110", S: "001000110", T: "000010110",
  U: "110000001", V: "011000001", W: "111000000", X: "010010001", Y: "110010000",
  Z: "011010000", "-": "010000101", "*": "010010100",
};

/** The card number as a scannable Code 39 barcode. */
export function Barcode({ value, height = 46 }: { value: string; height?: number }) {
  const text = `*${value.toUpperCase().replace(/[^0-9A-Z-]/g, "")}*`;
  const narrow = 1;
  const wide = 2.6;
  const bars: { x: number; w: number }[] = [];
  let x = 0;
  for (const ch of text) {
    const pattern = CODE39[ch];
    if (!pattern) continue;
    for (let i = 0; i < 9; i++) {
      const w = pattern[i] === "1" ? wide : narrow;
      if (i % 2 === 0) bars.push({ x, w });
      x += w;
    }
    x += narrow; // gap between characters
  }
  return (
    <svg className="ac-barcode" viewBox={`0 0 ${x} ${height}`} preserveAspectRatio="none" role="img" aria-label={`Barcode ${value}`}>
      {bars.map((b, i) => (
        <rect key={i} x={b.x} y={0} width={b.w} height={height} />
      ))}
    </svg>
  );
}

/** The library card: name, number, level and the barcode that is scanned at the door. */
export function CardFace({ reader, compact = false }: { reader: Reader; compact?: boolean }) {
  const { level } = levelFor(reader.xp);
  const since = reader.joined ? new Date(reader.joined).getFullYear() : new Date().getFullYear();
  return (
    <div className={`ac-card ${compact ? "is-compact" : ""}`}>
      <div className="ac-card-top">
        <img src="/assets/library/logo.webp" alt="" />
        <div>
          <span className="ac-card-kicker">StudyManor</span>
          <span className="ac-card-title">Reading room card</span>
        </div>
        <span className="ac-card-level">Lv {level}</span>
      </div>
      <div className="ac-card-name">{reader.displayName}</div>
      <div className="ac-card-meta">
        <span>{reader.guest ? "Guest card" : `@${reader.username}`}</span>
        <span>Member since {since}</span>
      </div>
      <div className="ac-card-strip">
        <Barcode value={reader.cardNo} />
        <span className="ac-card-no">{reader.cardNo}</span>
      </div>
    </div>
  );
}
