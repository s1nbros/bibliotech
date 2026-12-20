import { sb } from "./service";
import type { Copy, ShareKind } from "../library/copies";

const bucket = "library-shares";
export type Share = { path: string; title: string; sent: string; bytes: number };
export async function listShares(): Promise<Share[]> {
  const { data, error } = await (await sb()).rpc("my_library_shares");
  if (error) throw new Error("Couldn’t load shared copies. Try refreshing.");
  return data ?? [];
}

export async function sendCopy(from: string, to: string, kind: ShareKind, title: string, copy: Copy) {
  const { packCopy } = await import("../library/copies");
  const file = packCopy(copy, kind);
  const path = [from, to, crypto.randomUUID() + "." + kind].join("/");
  const { error } = await (await sb()).storage.from(bucket).upload(path, file, {
    metadata: { title }, cacheControl: "0", upsert: false,
  });
  if (error) throw new Error("Couldn’t send this copy. Check your connection and that you’re still friends.");
}

export async function receiveCopy(path: string, kind: ShareKind) {
  const { data, error } = await (await sb()).storage.from(bucket).download(path);
  if (error) throw new Error("This copy may have been withdrawn. Refresh and try again.");
  const { unpackCopy } = await import("../library/copies");
  try { return await unpackCopy(data, kind); }
  catch { throw new Error("This copy couldn’t be read safely. Ask your friend to share it again."); }
}

export async function removeCopy(path: string) {
  const { data, error } = await (await sb()).storage.from(bucket).remove([path]);
  if (error || !data.length) throw new Error("Couldn’t remove the shared copy. Refresh and try again.");
}
