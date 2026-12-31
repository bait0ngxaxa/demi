"use client";

import { PublicFormStatus } from "@/components/public-form/public-form-shell";
import { Button } from "@/components/ui/button";
import { connectionFailureMessage } from "@/components/ui/mutation-action-state";

/** A one-time link that could not be checked. It is not reported as expired: the same link is checked again in place. */
export function LinkCheckFailed({ idPrefix, onRetry }: { idPrefix: string; onRetry: () => void }): React.JSX.Element {
  return (
    <div className="space-y-6">
      <PublicFormStatus idPrefix={idPrefix} role="alert" title="ตรวจสอบลิงก์ไม่สำเร็จ" tone="warning">
        <p>{connectionFailureMessage}</p>
      </PublicFormStatus>
      <Button className="w-full" onClick={onRetry} variant="secondary">ลองอีกครั้ง</Button>
    </div>
  );
}
