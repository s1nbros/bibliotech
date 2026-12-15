import { useCallback, useEffect, useState } from "react";
import { account, type Reader, type ScanResult } from "./service";
import type { GiftId } from "./gifts";

/** The current reader (signed in, or this browser's guest card), kept fresh. */
export function useReader() {
  const [reader, setReader] = useState<Reader | null>(null);
  // what a sign-in link brought back: a password reset to finish, or an error to show
  const [linkReturn, setLinkReturn] = useState(() => account.takeReturn());

  const refresh = useCallback(async () => {
    const r = await account.reader();
    setReader(r);
    return r;
  }, []);

  useEffect(() => {
    void refresh();
    return account.onAuthChange((event) => {
      if (event === "PASSWORD_RECOVERY") setLinkReturn({ recovery: true, error: null });
      void refresh();
    });
  }, [refresh]);

  const scan = useCallback(async (): Promise<ScanResult> => {
    const r = reader ?? (await account.reader());
    const res = await account.scan(r);
    await refresh();
    return res;
  }, [reader, refresh]);

  const buy = useCallback(
    async (gift: GiftId) => {
      if (!reader) return;
      await account.buy(reader, gift);
      await refresh();
    },
    [reader, refresh],
  );

  const rename = useCallback(
    async (name: string) => {
      if (!reader) return;
      await account.setDisplayName(reader, name);
      await refresh();
    },
    [reader, refresh],
  );

  const signOut = useCallback(async () => {
    await account.signOut();
    await refresh();
  }, [refresh]);

  const clearLinkReturn = useCallback(() => setLinkReturn({ recovery: false, error: null }), []);

  return { reader, refresh, scan, buy, rename, signOut, linkReturn, clearLinkReturn };
}
