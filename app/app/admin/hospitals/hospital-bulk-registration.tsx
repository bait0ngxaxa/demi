"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState, type FormEvent } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FileInput } from "@/components/ui/file-input";
import {
  connectionFailureMessage,
  dispatchFormDataPreservingInput,
  useMutationActionState,
  withConnectionFailure,
  withUnavailableAsUnknown,
} from "@/components/ui/mutation-action-state";
import { InPlaceRefreshButton } from "@/components/ui/in-place-refresh";
import { notify } from "@/components/ui/notify";
import { Panel } from "@/components/ui/panel";
import { ScrollRegion } from "@/components/ui/scroll-region";
import { StatusBadge, type StatusVariant } from "@/components/ui/status-badge";
import { UnknownOutcomeAlert } from "@/components/ui/unknown-outcome-alert";
import {
  HOSPITAL_BULK_REGISTRATION_LIMIT,
  HOSPITAL_BULK_REGISTRATION_RECOMMENDED_ROWS,
} from "@/modules/hospital-governance/domain/hospital-registration-limits";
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

const registerFile = withUnavailableAsUnknown(applyHospitalBulkRegistrationAction);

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

/** One answer to "check this file". The object itself, not the filename, identifies everything that follows from it. */
type CheckedFile = { fileName: string | null; answer: HospitalBulkRegistrationActionState };
/** The answer to registering one checked file. */
type Registration = { file: CheckedFile | null; answer: HospitalBulkRegistrationActionState };

/** An ended session or a missing permission is answered before the server looks for the saved registration. */
function provesNothing({ answer }: Registration): boolean {
  return answer.status === "ERROR" && answer.code === "FORBIDDEN";
}

const noFile: CheckedFile = { fileName: null, answer: initialHospitalBulkRegistrationActionState };
const noRegistration: Registration = { file: null, answer: initialHospitalBulkRegistrationActionState };

/**
 * ADMIN imports Parent Hospitals from a UTF-8 CSV with one `name` column. Preview first; apply creates every row
 * as a pending Parent in one transaction or none. The server re-parses and re-evaluates the file at apply.
 *
 * Feedback, confirmations and recovery belong to one checked file. Choosing another file discards them, and nothing
 * can replace the file while a request is running or its outcome is unknown.
 */
export function HospitalBulkRegistration({ submissionNonce }: { submissionNonce: string }): React.JSX.Element {
  const router = useRouter();
  const handled = useRef<HospitalBulkRegistrationActionState | null>(null);
  const previewFormRef = useRef<HTMLFormElement>(null);
  // Blocks a second submit that arrives before React renders the pending state.
  const inFlight = useRef(false);
  const [discarded, setDiscarded] = useState<CheckedFile | null>(null);
  const [checked, checkDispatch, checking] = useActionState(
    async (_previous: CheckedFile, formData: FormData): Promise<CheckedFile> => {
      const file = formData.get("file");
      try {
        return {
          fileName: file instanceof File && file.name !== "" ? file.name : null,
          answer: await previewFile(initialHospitalBulkRegistrationActionState, formData),
        };
      } finally {
        inFlight.current = false;
      }
    },
    noFile,
  );
  const [registration, registerDispatch, registering, unresolved, resendRegistration] = useMutationActionState(
    async (_previous: Registration, { file, formData }: { file: CheckedFile; formData: FormData }): Promise<Registration> => {
      try {
        return { file, answer: await registerFile(initialHospitalBulkRegistrationActionState, formData) };
      } finally {
        inFlight.current = false;
      }
    },
    noRegistration,
    { provesNothing },
  );

  useEffect(() => {
    if (checked.answer.status === "PREVIEW") previewFormRef.current?.reset();
  }, [checked]);

  useEffect(() => {
    const { answer } = registration;
    if (answer === handled.current) return;
    handled.current = answer;
    if (answer.status === "APPLIED") {
      notify.success(answer.replayed ? "ไฟล์นี้ถูกนำเข้าไปแล้ว ไม่ได้เพิ่มซ้ำ" : "เพิ่มโรงพยาบาลแม่ข่ายจากไฟล์แล้ว");
      router.refresh();
    }
  }, [registration, router]);

  const file = checked === discarded ? null : checked;
  const outcome = file !== null && registration.file === file ? registration.answer : null;
  // A rejected apply carries the re-evaluated rows; they replace the preview the ADMIN confirmed.
  const preview = outcome?.status === "PREVIEW"
    ? outcome
    : outcome?.status !== "APPLIED" && file?.answer.status === "PREVIEW" ? file.answer : null;
  const rows = preview?.rows ?? [];
  const blocked = rows.some(({ status }) => BLOCKING.has(status));
  const locked = checking || registering || unresolved;
  // The next file needs the nonce of the refreshed page: this one already belongs to a finished registration.
  const nonceUsed = registration.answer.status === "APPLIED" && registration.answer.submissionNonce === submissionNonce;

  function submitFile(event: FormEvent<HTMLFormElement>): void {
    if (locked || nonceUsed || inFlight.current) {
      event.preventDefault();
      return;
    }
    inFlight.current = true;
    dispatchFormDataPreservingInput(event, checkDispatch);
  }

  function submitRegistration(event: FormEvent<HTMLFormElement>): void {
    if (file === null || locked || inFlight.current) {
      event.preventDefault();
      return;
    }
    inFlight.current = true;
    dispatchFormDataPreservingInput(event, (formData) => registerDispatch({ file, formData }));
  }

  return (
    <Panel aria-labelledby="bulk-hospital-heading">
      <h2 className="text-xl font-semibold tracking-[-0.02em]" id="bulk-hospital-heading">นำเข้าโรงพยาบาลแม่ข่ายจากไฟล์</h2>
      <p className="mt-2 text-sm leading-6 text-text-muted">
        ทุกรายการจะเป็นแม่ข่ายในสถานะรอขึ้นทะเบียน รพ.สต. และหน่วยบริการลูกข่ายให้แม่ข่ายสร้างเอง
      </p>
      <p className="mt-1 text-sm leading-6 text-text-muted">
        {`รองรับสูงสุด ${HOSPITAL_BULK_REGISTRATION_LIMIT} แห่งต่อไฟล์ แนะนำให้นำเข้าครั้งละไม่เกิน ${HOSPITAL_BULK_REGISTRATION_RECOMMENDED_ROWS} แห่ง เพื่อลดโอกาสที่การนำเข้าจะใช้เวลานานเกินไป`}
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
      <form action={checkDispatch} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={submitFile} ref={previewFormRef}>
        <input name="submissionNonce" type="hidden" value={submissionNonce} />
        <div className="min-w-0 flex-1">
          <label className="text-sm font-semibold text-text" htmlFor="bulk-hospital-file">ไฟล์ CSV</label>
          <FileInput
            accept=".csv,text/csv"
            className="mt-2"
            disabled={locked || nonceUsed}
            id="bulk-hospital-file"
            name="file"
            onChange={() => setDiscarded(checked)}
            required
          />
        </div>
        <Button disabled={locked || nonceUsed} loading={checking} size="compact" type="submit" variant="secondary">
          {checking ? "กำลังตรวจสอบ..." : "ตรวจสอบไฟล์"}
        </Button>
      </form>
      {file?.answer.status === "ERROR" && !checking ? <Alert className="mt-3" role="alert" variant="danger">{file.answer.message}</Alert> : null}

      {preview ? (
        <form className="mt-6" onSubmit={submitRegistration}>
          <input name="csvText" type="hidden" value={preview.csvText} />
          <input name="submissionNonce" type="hidden" value={preview.submissionNonce} />
          {file?.fileName ? <p className="mb-3 break-words text-sm text-text-muted">ไฟล์ที่ตรวจสอบ: <span className="font-semibold text-text">{file.fileName}</span></p> : null}
          {preview.message && !locked ? <Alert className="mb-3" role="alert" variant="warning">{preview.message}</Alert> : null}
          {/* The submitted names and confirmations stay as they were sent until the outcome is known. */}
          <fieldset className="m-0 min-w-0 border-0 p-0" disabled={locked}>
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
            <Button className="mt-4" disabled={blocked || locked} loading={registering} size="compact" type="submit" variant="primary">
              {registering ? "กำลังเพิ่ม..." : `เพิ่ม ${rows.length.toLocaleString("th-TH")} แห่ง`}
            </Button>
          </fieldset>
          {outcome?.status === "ERROR" && (!locked || (unresolved && !registering && outcome.code === "FORBIDDEN")) ? <Alert className="mt-3" role="alert" variant="danger">{outcome.message}</Alert> : null}
          <UnknownOutcomeAlert active={unresolved} className="mt-3" recovery={{ kind: "resend", onResend: resendRegistration, resending: registering }} />
        </form>
      ) : null}

      {outcome?.status === "APPLIED" && !checking ? (
        // Announced by the success Toast.
        <Alert className="mt-4" role="none" variant="success">
          <p>
            {outcome.replayed
              ? "ไฟล์นี้ถูกนำเข้าไปแล้ว ระบบไม่ได้เพิ่มซ้ำ"
              : `เพิ่มโรงพยาบาลแม่ข่าย ${outcome.count.toLocaleString("th-TH")} แห่งแล้ว ผู้รับผิดชอบสมัครใช้งานผ่านหน้าขึ้นทะเบียนได้ทันที`}
          </p>
          {nonceUsed && outcome.refreshFailed ? (
            <>
              <p className="mt-1">ยังโหลดข้อมูลล่าสุดไม่ได้ กรุณาโหลดข้อมูลก่อนนำเข้าไฟล์ถัดไป</p>
              <InPlaceRefreshButton className="mt-3" size="compact" variant="secondary">โหลดข้อมูลล่าสุด</InPlaceRefreshButton>
            </>
          ) : nonceUsed ? <p className="mt-1">กำลังเตรียมรายการถัดไป</p> : null}
        </Alert>
      ) : null}
    </Panel>
  );
}
