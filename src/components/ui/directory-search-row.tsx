import type { ReactNode } from "react";

import { PendingSubmitButton } from "./pending-submit-button";

export function DirectorySearchDraftNotice({ hasAppliedSearch, id }: { hasAppliedSearch: boolean; id: string }): React.JSX.Element {
  return (
    <p className="text-sm text-text-muted" id={id}>
      {hasAppliedSearch
        ? "ยังไม่ได้ใช้คำค้นใหม่ ผลลัพธ์ยังอ้างอิงการค้นหาก่อนหน้า"
        : "กดค้นหาเพื่อใช้เงื่อนไขใหม่"}
    </p>
  );
}

export function DirectorySearchRow({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 @lg/workspace:gap-3">
      {children}
      <PendingSubmitButton className="max-w-28 px-3 @lg/workspace:max-w-none @lg/workspace:px-5" pendingLabel="กำลังค้นหา…">
        ค้นหา
      </PendingSubmitButton>
    </div>
  );
}
