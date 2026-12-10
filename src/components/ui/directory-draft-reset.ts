"use client";

import { createContext, useContext, useEffect, useState } from "react";

export const DirectorySearchResetContext = createContext(0);

export function useDirectoryHistoryVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    // History can restore an entry with identical criteria (for example, a different result page).
    const restore = (): void => setVersion((previous) => previous + 1);
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  return version;
}

export function useDirectorySearchReset(): string {
  const clearAllVersion = useContext(DirectorySearchResetContext);
  const historyVersion = useDirectoryHistoryVersion();
  return `${clearAllVersion}:${historyVersion}`;
}
