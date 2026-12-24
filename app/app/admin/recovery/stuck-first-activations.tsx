"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { Alert } from "@/components/ui/alert";
import { buttonClassName } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Panel } from "@/components/ui/panel";
import {
  reconcileFirstActivationAction,
  type FirstActivationReconcileActionResult,
} from "@/modules/account-security/transport/server-actions";

export type StuckFirstActivationRow = {
  userId: string;
  displayName: string;
  hospitalName: string | null;
  kind: "STAFF" | "OSM" | "PATIENT" | "CHILD_OWNER" | "PARENT_OWNER" | "SELF_REGISTRATION";
  since: string;
};

const KIND_LABELS: Record<StuckFirstActivationRow["kind"], string> = {
  STAFF: "เจ้าหน้าที่โรงพยาบาล",
  OSM: "อสม.",
  PATIENT: "ผู้ป่วย",
  CHILD_OWNER: "แอดมินโรงพยาบาลลูกข่าย",
  PARENT_OWNER: "แอดมินโรงพยาบาลแม่ข่าย",
  SELF_REGISTRATION: "ลงทะเบียนด้วยตนเอง",
};

function formatThaiDate(value: string): string {
  return new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" }).format(new Date(value));
}

export function StuckFirstActivations({ activations, hasMore }: { activations: StuckFirstActivationRow[]; hasMore: boolean }): React.JSX.Element {
  const router = useRouter();
  const [confirming, setConfirming] = useState<StuckFirstActivationRow | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [result, setResult] = useState<{ userId: string; state: FirstActivationReconcileActionResult } | null>(null);

  async function reconcile(userId: string): Promise<void> {
    if (pendingId) return;
    setPendingId(userId);
    try {
      const state = await reconcileFirstActivationAction(userId);
      setResult({ userId, state });
      if (state.status === "SUCCESS") router.refresh();
    } catch {
      setResult({ userId, state: { status: "ERROR", message: "ระบบไม่พร้อมตรวจสอบ กรุณาลองอีกครั้ง" } });
    } finally {
      setPendingId(null);
      setConfirming(null);
    }
  }

  return (
    <Panel>
      <h2 className="text-xl font-semibold text-text">บัญชีที่เปิดใช้งานครั้งแรกไม่สำเร็จ</h2>
      <p className="mt-2 text-sm leading-6 text-text-muted">
        ระบบไม่ทราบว่าตั้งรหัสผ่านครั้งแรกสำเร็จหรือไม่ จึงหยุดบัญชีไว้ การแก้ไขจะล้างการตั้งรหัสผ่านที่ค้างและปิดลิงก์เดิม ข้อมูลผู้ใช้และโรงพยาบาลไม่เปลี่ยน
      </p>
      {result?.state.status === "SUCCESS" ? (
        <Alert className="mt-4" variant="success">ปลดล็อกแล้ว ลิงก์เดิมใช้ไม่ได้ ให้ออกลิงก์ใหม่ หรือให้เจ้าของบัญชีลงทะเบียนใหม่</Alert>
      ) : null}
      {activations.length === 0 ? (
        <p className="mt-4 text-sm text-text-muted">ไม่มีบัญชีที่ค้าง</p>
      ) : (
        <ul className="mt-4 divide-y divide-border rounded-lg border border-border">
          {activations.map((activation) => (
            <li className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between" key={activation.userId}>
              <div className="min-w-0">
                <p className="break-words font-medium text-text">{activation.displayName}{activation.hospitalName ? ` · ${activation.hospitalName}` : ""}</p>
                <p className="text-sm text-text-muted">{KIND_LABELS[activation.kind]} · ค้างตั้งแต่ {formatThaiDate(activation.since)}</p>
                {result?.userId === activation.userId && result.state.status === "ERROR" ? (
                  <Alert className="mt-2" variant="warning">{result.state.message}</Alert>
                ) : null}
              </div>
              <button
                className={buttonClassName({ variant: "secondary", size: "compact" })}
                disabled={pendingId !== null}
                onClick={() => setConfirming(activation)}
                type="button"
              >
                {pendingId === activation.userId ? "กำลังตรวจสอบ…" : "ตรวจสอบและปลดล็อก"}
              </button>
            </li>
          ))}
        </ul>
      )}
      {hasMore ? <p className="mt-3 text-sm text-text-muted">แสดงรายการที่ค้างนานที่สุดก่อน ยังมีรายการอื่นอีก</p> : null}
      <ConfirmDialog
        confirmLabel="ตรวจสอบและปลดล็อก"
        description="ลิงก์เดิมจะใช้ไม่ได้ เจ้าของบัญชีต้องใช้ลิงก์ใหม่หรือลงทะเบียนใหม่"
        onCancel={() => setConfirming(null)}
        onConfirm={() => { if (confirming) void reconcile(confirming.userId); }}
        open={confirming !== null}
        pending={pendingId !== null}
        pendingLabel="กำลังตรวจสอบ…"
        title={`ปลดล็อกบัญชีของ ${confirming?.displayName ?? ""} หรือไม่`}
      />
    </Panel>
  );
}
