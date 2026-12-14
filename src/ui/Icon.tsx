/** The site's picture icons (rendered with Higgsfield), used in place of emoji. */
export type IconName =
  | "flame"
  | "xp"
  | "ticket"
  | "bookcase"
  | "quill"
  | "upload"
  | "book"
  | "wave"
  | "cat"
  | "candle"
  | "gilded"
  | "moon";

export function Icon({ name, size = 20, className = "" }: { name: IconName; size?: number; className?: string }) {
  return (
    <img
      className={`ico ${className}`}
      src={`/assets/icons/${name}.webp`}
      width={size}
      height={size}
      alt=""
      aria-hidden
      draggable={false}
      loading="lazy"
      decoding="async"
    />
  );
}
