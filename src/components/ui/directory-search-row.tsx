import type { ReactNode } from "react";

import { PendingSubmitButton } from "./pending-submit-button";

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
