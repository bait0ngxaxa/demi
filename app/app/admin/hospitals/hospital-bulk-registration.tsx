"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FileInput } from "@/components/ui/file-input";
import {
  connectionFailureMessage,
  submitPreservingInput,
  useMutationActionState,
  withConnectionFailure,
} from "@/components/ui/mutation-action-state";
import { notify } from "@/components/ui/notify";
import { Panel } from "@/components/ui/panel";
import { ScrollRegion } from "@/components/ui/scroll-region";
import { StatusBadge, type StatusVariant } from "@/components/ui/status-badge";
import { UnknownOutcomeAlert } from "@/components/ui/unknown-outcome-alert";
import {
  initialHospitalBulkRegistrationActionState,
  type HospitalBulkRegistrationActionState,
  type HospitalBulkRegistrationPreviewRowState,
} from "@/modules/hospital-service-areas/transport/action-state";
import {
  applyHospitalBulkRegistrationAction,
  previewHospitalBulkRegistrationAction,
} from "@/modules/hospital-service-areas/transport/server-actions";

const rowStatusCopy: Record<HospitalBulkRegistrationPreviewRowState["status"], { label: string; variant: StatusVariant }> = {
  OK: { label: "พร้อมเพิ่ม", variant: "success" },
  INVALID: { label: "ข้อมูลไม่ถูกต้อง", variant: "danger" },
  SIMILAR_NAME: { label: "ชื่อใกล้เคียง · ต้องยืนยัน", variant: "warning" },
};

const previewFile = withConnectionFailure<HospitalBulkRegistrationActionState, FormData>(
  previewHospitalBulkRegistrationAction,
  () => ({ status: "ERROR", message: connectionFailureMessage }),
);

const BLOCKING = new Set<HospitalBulkRegistrationPreviewRowState["status"]>(["INVALID"]);

function SimilarMatches({ row }: { row: HospitalBulkRegistrationPreviewRowState }): React.JSX.Element | null {
  if (row.similarTo.length === 0) return null;
  return (
    <ul className="mt-1 space-y-0.5 text-xs leading-5 text-text-muted">
      {row.similarTo.map((match, index) => (
        <li key={`${match.source}-${index}`}>
          {match.source === "EXISTING" ? "มีในระบบ: " : "ซ้ำกับแถวอื่นในไฟล์: "}
          {match.name}
        </li>
      ))}
    </ul>
  );
}

/**
 * O1-A: ADMIN imports Parent Hospitals from a UTF-8 CSV with one `name` column. Preview first; apply creates every row
 * as a pending Parent in one transaction or none. The server re-parses and re-evaluates the file at apply.
 */
export function HospitalBulkRegistration({ submissionNonce }: { submissionNonce: string }): React.JSX.Element {
  const router = useRouter();
  const [preview, previewDispatch, previewPending] = useActionState(previewFile, initialHospitalBulkRegistrationActionState);
  const [applied, applyDispatch, applyPending, applyUnknown, resendApply] = useMutationActionState(applyHospitalBulkRegistrationAction, initialHospitalBulkRegistrationActionState);
  const handled = useRef<HospitalBulkRegistrationActionState | null>(null);
  const previewFormRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (preview.status === "PREVIEW") previewFormRef.current?.reset();
  }, [preview]);

  useEffect(() => {
    if (applied === handled.current) return;
    handled.current = applied;
    if (applied.status === "APPLIED") {
      notify.success(applied.replayed ? "ไฟล์นี้ถูกนำเข้าไปแล้ว ไม่ได้เพิ่มซ้ำ" : "เพิ่มโรงพยาบาลแม่ข่ายจากไฟล์แล้ว");
      router.refresh();
    }
  }, [applied, router]);

  // A rejected apply carries the re-evaluated rows; they replace the preview the ADMIN confirmed.
  const current = applied.status === "PREVIEW" && preview.status === "PREVIEW" && applied.csvText === preview.csvText ? applied : preview;
  const rows = current.status === "PREVIEW" ? current.rows : [];
  const blocked = rows.some(({ status }) => BLOCKING.has(status));
  // A preview belongs to the nonce rendered with it; after an apply the refreshed page renders a new nonce.
  const showPreview = current.status === "PREVIEW" && current.submissionNonce === submissionNonce &&
    !(applied.status === "APPLIED" && applied.submissionNonce === current.submissionNonce);

  return (
    <Panel aria-labelledby="bulk-hospital-heading">
      <h2 className="text-xl font-semibold tracking-[-0.02em]" id="bulk-hospital-heading">นำเข้าโรงพยาบาลแม่ข่ายจากไฟล์</h2>
      <p className="mt-2 text-sm leading-6 text-text-muted">
        ทุกรายการจะเป็นแม่ข่ายในสถานะรอขึ้นทะเบียน นำเข้าได้ครั้งละไม่เกิน 200 รายการ รพ.สต. และหน่วยบริการลูกข่ายให้แม่ข่ายสร้างเอง
      </p>
      <div className="mt-4 rounded-control border border-border bg-surface-muted/50 p-4 text-sm leading-6 text-text">
        <p className="font-semibold">วิธีเตรียมไฟล์</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>
            <a
              className="font-semibold text-brand-strong underline underline-offset-4 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring"
              download
              href="/templates/hospital-parent-import-template.csv"
            >
              ดาวน์โหลดไฟล์ตัวอย่าง (.csv)
            </a>{" "}
            แล้วเปิดด้วย Excel หรือ Google Sheets ห้ามแก้หรือลบบรรทัดหัวตาราง
          </li>
          <li>กรอกชื่อโรงพยาบาลแม่ข่ายในคอลัมน์ <code>name</code> บรรทัดละหนึ่งแห่ง ตั้งแต่บรรทัดที่ 2 (ไม่เกิน 200 ตัวอักษร เช่น โรงพยาบาลขอนแก่น)</li>
          <li>บันทึกเป็น CSV แบบ UTF-8 (ใน Excel เลือก “CSV UTF-8 (Comma delimited)”) แล้วอัปโหลดด้านล่าง</li>
        </ol>
      </div>
      <form action={previewDispatch} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={submitPreservingInput(previewDispatch)} ref={previewFormRef}>
        <input name="submissionNonce" type="hidden" value={submissionNonce} />
        <div className="min-w-0 flex-1">
          <label className="text-sm font-semibold text-text" htmlFor="bulk-hospital-file">ไฟล์ CSV</label>
          <FileInput
            accept=".csv,text/csv"
            className="mt-2"
            id="bulk-hospital-file"
            name="file"
            required
          />
        </div>
        <Button disabled={previewPending} loading={previewPending} size="compact" type="submit" variant="secondary">
          {previewPending ? "กำลังตรวจสอบ..." : "ตรวจสอบไฟล์"}
        </Button>
      </form>
      {preview.status === "ERROR" ? <Alert className="mt-3" role="alert" variant="danger">{preview.message}</Alert> : null}

      {showPreview && current.status === "PREVIEW" ? (
        <form action={applyDispatch} className="mt-6" onSubmit={submitPreservingInput(applyDispatch)}>
          <input name="csvText" type="hidden" value={current.csvText} />
          <input name="submissionNonce" type="hidden" value={current.submissionNonce} />
          {current.message ? <Alert className="mb-3" role="alert" variant="warning">{current.message}</Alert> : null}
          <ScrollRegion label="ตารางผลตรวจสอบไฟล์ เลื่อนดูได้" className="overflow-x-auto">
            <table className="w-full min-w-[28rem] text-left text-sm">
              <caption className="sr-only">ผลตรวจสอบไฟล์ก่อนนำเข้า</caption>
              <thead className="border-b border-border text-text-muted">
                <tr>
                  <th className="py-2 pr-3 font-semibold" scope="col">บรรทัด</th>
                  <th className="py-2 pr-3 font-semibold" scope="col">ชื่อโรงพยาบาล</th>
                  <th className="py-2 font-semibold" scope="col">ผลตรวจสอบ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((row) => (
                  // A confirmation belongs to the row and the names it was compared with; a new file or match starts unconfirmed.
                  <tr key={JSON.stringify([row.rowNumber, row.name, row.similarTo.map(({ name }) => name)])}>
                    <td className="py-2 pr-3 align-top tabular-nums">{row.rowNumber}</td>
                    <td className="py-2 pr-3 align-top break-words">{row.name || "-"}<SimilarMatches row={row} /></td>
                    <td className="py-2 align-top">
                      <StatusBadge variant={rowStatusCopy[row.status].variant}>{rowStatusCopy[row.status].label}</StatusBadge>
                      {row.status === "SIMILAR_NAME" ? (
                        <label className="mt-2 flex min-h-11 items-center gap-2 text-sm" htmlFor={`confirm-row-${row.rowNumber}`}>
                          <input id={`confirm-row-${row.rowNumber}`} name="confirmRow" type="checkbox" value={row.rowNumber} />
                          ยืนยันว่าเป็นโรงพยาบาลคนละแห่ง
                        </label>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
          {blocked ? (
            <p className="mt-3 text-sm text-danger">แก้ไขรายการที่ไม่ถูกต้องในไฟล์แล้วตรวจสอบใหม่ ระบบจะไม่เพิ่มรายการใดจนกว่าไฟล์จะถูกต้องทั้งหมด</p>
          ) : null}
          <Button className="mt-4" disabled={blocked || applyPending || applyUnknown} loading={applyPending} size="compact" type="submit" variant="primary">
            {applyPending ? "กำลังเพิ่ม..." : `เพิ่ม ${rows.length.toLocaleString("th-TH")} แห่ง`}
          </Button>
          {applied.status === "ERROR" ? <Alert className="mt-3" role="alert" variant="danger">{applied.message}</Alert> : null}
          <UnknownOutcomeAlert active={applyUnknown} className="mt-3" recovery={{ kind: "resend", onResend: resendApply, resending: applyPending }} />
        </form>
      ) : null}

      {applied.status === "APPLIED" && !showPreview ? (
        <Alert className="mt-4" variant="success">
          {applied.replayed
            ? "ไฟล์นี้ถูกนำเข้าไปแล้ว ระบบไม่ได้เพิ่มซ้ำ"
            : `เพิ่มโรงพยาบาลแม่ข่าย ${applied.count.toLocaleString("th-TH")} แห่งแล้ว ผู้รับผิดชอบสมัครใช้งานผ่านหน้าขึ้นทะเบียนได้ทันที`}
        </Alert>
      ) : null}
    </Panel>
  );
}
