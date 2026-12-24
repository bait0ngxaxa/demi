"use client";

import Link from "next/link";
import { useCallback, useRef, useState } from "react";

import { NetworkMutationForm } from "@/components/hospital-network/network-mutation-form";
import { Alert } from "@/components/ui/alert";
import { Panel } from "@/components/ui/panel";
import { StatusBadge, type StatusVariant } from "@/components/ui/status-badge";
import {
  cancelParentOwnerInvitationAction,
  changeParentOwnerInviteeAction,
  inviteParentOwnerAction,
  issueParentOwnerLinkAction,
  revokeParentOwnerLinkAction,
} from "@/modules/hospital-onboarding/transport/parent-owner-invitation-actions";
import type { ChildOwnerInvitationActionState } from "@/modules/hospital-service-areas/transport/action-state";

import { ChildOwnerInvitationForm, ChildOwnerInviteeFields, InvitationResult } from "../../../hospitals/network/child-owner-invitation-form";

export type ParentOwnerInvitationSectionProps = {
  hospital: { id: string; name: string };
  availability: "FIRST_OWNER" | "REPLACEMENT" | "PENDING_APPLICATION" | "UNAVAILABLE";
  pendingApplication: { id: string; createdAt: string } | null;
  invitation: {
    membershipId: string;
    inviteeName: string;
    invitedAt: string;
    delivery: "ACTIVATION_LINK" | "ACCOUNT_ACCEPTANCE" | "ADMIN_RESET_REQUIRED";
    link: { status: "OPEN" | "EXPIRED" | "IN_USE" | "NONE" | "RECONCILIATION_REQUIRED"; expiresAt: string | null; mode: "REMOTE" | "ASSISTED" | null };
  } | null;
  lastDeclinedAt: string | null;
  /** Fresh per render; the page refreshes after every success, so each submission gets its own nonce. */
  submissionNonce: string;
};

type InvitationStatus = { label: string; variant: StatusVariant; detail: string };

function formatDateTime(value: string): string {
  return new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" }).format(new Date(value));
}

function invitationStatus(invitation: NonNullable<ParentOwnerInvitationSectionProps["invitation"]>): InvitationStatus {
  if (invitation.delivery === "ADMIN_RESET_REQUIRED") {
    return {
      label: "ต้องให้ผู้ดูแลระบบ DEMI กู้คืนบัญชี",
      variant: "danger",
      detail: "บัญชีนี้ถูกพักไว้ ผู้ดูแลระบบ DEMI ต้องยืนยันตัวตนและรีเซ็ตรหัสผ่านก่อน ผู้ถูกเชิญจึงจะตอบรับคำเชิญได้ด้วยตนเอง",
    };
  }
  if (invitation.delivery === "ACCOUNT_ACCEPTANCE") {
    return { label: "รอตอบรับ", variant: "info", detail: "ผู้ถูกเชิญมีบัญชี DEMI อยู่แล้ว และต้องตอบรับในบัญชีของตนเอง" };
  }
  const link = invitation.link;
  if (link.status === "RECONCILIATION_REQUIRED") {
    return {
      label: "ต้องให้ผู้ดูแลระบบ DEMI ตรวจสอบ",
      variant: "danger",
      detail: "ระบบไม่ทราบว่าตั้งรหัสผ่านครั้งแรกสำเร็จหรือไม่ ต้องปลดล็อกบัญชีก่อน จึงจะออกลิงก์ใหม่ได้",
    };
  }
  if (link.status === "EXPIRED") return { label: "หมดอายุ", variant: "neutral", detail: "ลิงก์หมดอายุแล้ว ออกลิงก์ใหม่ได้" };
  return {
    label: "รอเปิดใช้งาน",
    variant: "warning",
    detail: link.status === "OPEN"
      ? `ลิงก์ใช้ได้ถึง ${link.expiresAt ? formatDateTime(link.expiresAt) : "-"}${link.mode === "ASSISTED" ? " (เปิดใช้งานต่อหน้า)" : ""}`
      : link.status === "IN_USE"
        ? "ผู้ถูกเชิญกำลังเปิดใช้งานอยู่"
        : "ยังไม่มีลิงก์ที่ใช้ได้ ออกลิงก์ใหม่ได้",
  };
}

/**
 * ADR-0024 (path B): platform ADMIN invites the first OWNER of a pending Parent Hospital, or a replacement OWNER of an
 * ACTIVE Parent without one, with the same form and one-time result as a Child OWNER invitation. The one-time link is
 * kept here so it survives the refresh that replaces the form that issued it.
 */
export function ParentOwnerInvitationSection(props: ParentOwnerInvitationSectionProps): React.JSX.Element {
  const { hospital, availability, invitation, pendingApplication } = props;
  const [result, setResult] = useState<Extract<ChildOwnerInvitationActionState, { status: "SUCCESS" }> | null>(null);
  const keepResult = useCallback((next: Extract<ChildOwnerInvitationActionState, { status: "SUCCESS" }>) => setResult(next), []);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const inviteeNationalIdRef = useRef<HTMLInputElement>(null);
  const returnFocusTarget = useCallback(() => headingRef.current, []);
  const target = { hospitalId: hospital.id };
  const replacement = availability === "REPLACEMENT";
  const title = replacement ? "เชิญแอดมินโรงพยาบาลคนใหม่" : "เชิญแอดมินโรงพยาบาลคนแรก";
  const manageable = availability === "FIRST_OWNER" || availability === "REPLACEMENT";
  const status = invitation ? invitationStatus(invitation) : null;
  // A pending Parent rejoins the public application list once its invitation ends; a replacement does not.
  const returnsToPublicList = availability === "FIRST_OWNER";

  return (
    <section aria-labelledby="parent-owner-invitation-heading">
      <Panel className="min-w-0">
        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-xl font-semibold tracking-[-0.02em] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring" id="parent-owner-invitation-heading" ref={headingRef} tabIndex={-1}>{title}</h2>
            <p className="mt-2 text-sm leading-6 text-text-muted">
              {replacement
                ? "โรงพยาบาลนี้ยังไม่มีแอดมินโรงพยาบาลที่ใช้งานได้ แอดมินคนใหม่จะจัดการเจ้าหน้าที่ อสม. และเครือข่ายของโรงพยาบาลเอง"
                : "เมื่อผู้ถูกเชิญตอบรับ โรงพยาบาลจะเปิดใช้งานทันที ระหว่างที่คำเชิญเปิดอยู่จะไม่แสดงในหน้าขอขึ้นทะเบียน"}
            </p>
          </div>
          {status ? <StatusBadge variant={status.variant}>{status.label}</StatusBadge> : null}
        </div>

        {availability === "PENDING_APPLICATION" && pendingApplication ? (
          <Alert className="mt-4" variant="info">
            <p className="font-semibold">มีคำขอขึ้นทะเบียนรอพิจารณา</p>
            <p className="mt-1">
              ส่งคำขอเมื่อ {formatDateTime(pendingApplication.createdAt)} ต้องอนุมัติหรือปฏิเสธคำขอนี้ก่อน จึงจะเชิญแอดมินโรงพยาบาลจากหน้านี้ได้
            </p>
            <Link
              className="mt-2 inline-flex min-h-11 items-center font-semibold text-brand-strong underline underline-offset-4"
              href={`/app/admin/hospital-onboarding/${encodeURIComponent(pendingApplication.id)}`}
            >
              ตรวจสอบคำขอ
            </Link>
          </Alert>
        ) : null}

        {invitation && status ? (
          <div className="mt-4 border-t border-border pt-4">
            <p className="break-words text-sm leading-6 text-text-muted">
              ผู้ถูกเชิญ: <span className="font-semibold text-text">{invitation.inviteeName}</span> · เชิญเมื่อ {formatDateTime(invitation.invitedAt)}
            </p>
            <p className="mt-1 text-sm leading-6 text-text-muted">{status.detail}</p>
            {invitation.delivery === "ADMIN_RESET_REQUIRED" || invitation.link.status === "RECONCILIATION_REQUIRED" ? (
              <Link className="mt-1 inline-flex min-h-11 items-center font-semibold text-brand-strong underline underline-offset-4" href="/app/admin/recovery">
                เปิดเครื่องมือกู้คืนบัญชี
              </Link>
            ) : null}
            {/* ADR-0024: an open invitation can always be withdrawn, whatever its state or the Hospital's. */}
            <div className="mt-2">
              <NetworkMutationForm
                action={cancelParentOwnerInvitationAction}
                confirmation={{
                  title: `ยกเลิกคำเชิญของ ${invitation.inviteeName} หรือไม่`,
                  description: [
                    "คำเชิญและลิงก์จะใช้ไม่ได้ทันที",
                    returnsToPublicList
                      ? "โรงพยาบาลจะกลับไปอยู่ในรายชื่อขอขึ้นทะเบียนสาธารณะ และเชิญแอดมินโรงพยาบาลคนใหม่ได้ภายหลัง"
                      : "เชิญแอดมินโรงพยาบาลคนใหม่ได้ภายหลัง",
                    invitation.delivery === "ADMIN_RESET_REQUIRED" ? "บัญชีของผู้ถูกเชิญยังคงถูกพักไว้จนกว่าจะกู้คืนบัญชี" : null,
                  ].filter(Boolean).join(" "),
                  confirmLabel: "ยกเลิกคำเชิญ",
                  destructive: true,
                }}
                hidden={{ ...target, membershipId: invitation.membershipId }}
                returnFocusTarget={returnFocusTarget}
                submitLabel="ยกเลิกคำเชิญ"
                submitVariant="ghost"
              />
            </div>
          </div>
        ) : props.lastDeclinedAt && manageable ? (
          <p className="mt-4 text-sm leading-6 text-warning">ผู้ถูกเชิญปฏิเสธคำเชิญเมื่อ {formatDateTime(props.lastDeclinedAt)} · เชิญแอดมินโรงพยาบาลคนใหม่ได้ด้านล่าง</p>
        ) : null}

        {result ? <InvitationResult audience="PLATFORM_ADMIN" state={result} /> : null}

        {manageable ? (
          <div className="mt-4 space-y-3 border-t border-border pt-4">
            {invitation?.delivery === "ACTIVATION_LINK" && invitation.link.status !== "RECONCILIATION_REQUIRED" ? (
              <div className="flex flex-wrap gap-2">
                <ChildOwnerInvitationForm
                  action={issueParentOwnerLinkAction}
                  audience="PLATFORM_ADMIN"
                  confirmation={{
                    title: "ออกลิงก์ใหม่หรือไม่",
                    description: "ลิงก์เดิมจะใช้ไม่ได้ทันที ส่งลิงก์หรือคิวอาร์โค้ดใหม่ให้ผู้ถูกเชิญ (ใช้ได้ 24 ชั่วโมง)",
                    confirmLabel: "ออกลิงก์ใหม่",
                  }}
                  hidden={{ ...target, mode: "REMOTE" }}
                  onSuccess={keepResult}
                  submitLabel="ออกลิงก์ใหม่"
                />
                <ChildOwnerInvitationForm
                  action={issueParentOwnerLinkAction}
                  audience="PLATFORM_ADMIN"
                  confirmation={{
                    title: "เปิดใช้งานต่อหน้าหรือไม่",
                    description: "ลิงก์เดิมจะใช้ไม่ได้ทันที ลิงก์ใหม่ใช้บนเครื่องนี้ได้ 15 นาที",
                    confirmLabel: "เปิดใช้งานต่อหน้า",
                  }}
                  hidden={{ ...target, mode: "ASSISTED" }}
                  onSuccess={keepResult}
                  submitLabel="เปิดใช้งานต่อหน้า"
                  submitVariant="ghost"
                />
                {invitation.link.status === "OPEN" ? (
                  <NetworkMutationForm
                    action={revokeParentOwnerLinkAction}
                    confirmation={{
                      title: "ยกเลิกลิงก์หรือไม่",
                      description: "ลิงก์นี้จะใช้ไม่ได้ทันที คำเชิญยังเปิดอยู่ และออกลิงก์ใหม่ได้ภายหลัง",
                      confirmLabel: "ยกเลิกลิงก์",
                      destructive: true,
                    }}
                    hidden={target}
                    returnFocusTarget={returnFocusTarget}
                    submitLabel="ยกเลิกลิงก์"
                    submitVariant="ghost"
                  />
                ) : null}
              </div>
            ) : null}



            {invitation ? (
              <ChildOwnerInvitationForm
                action={changeParentOwnerInviteeAction}
                audience="PLATFORM_ADMIN"
                hidden={{ ...target, submissionNonce: props.submissionNonce }}
                idempotent
                onSuccess={keepResult}
                taskDialog={{
                  title: `เปลี่ยนแอดมินโรงพยาบาลของ ${hospital.name}`,
                  triggerLabel: "เปลี่ยนผู้ถูกเชิญ",
                  description: `คำเชิญและลิงก์ของ ${invitation.inviteeName} จะใช้ไม่ได้ทันที`,
                  destructive: true,
                  initialFocusRef: inviteeNationalIdRef,
                  returnFocusTarget,
                }}
                submitLabel="เปลี่ยนผู้ถูกเชิญ"
              >
                <ChildOwnerInviteeFields idPrefix={`parent-owner-change-${hospital.id}`} nationalIdRef={inviteeNationalIdRef} />
              </ChildOwnerInvitationForm>
            ) : (
              <ChildOwnerInvitationForm
                action={inviteParentOwnerAction}
                audience="PLATFORM_ADMIN"
                hidden={{ ...target, submissionNonce: props.submissionNonce }}
                idempotent
                onSuccess={keepResult}
                taskDialog={{
                  title,
                  triggerLabel: replacement ? "เชิญแอดมินโรงพยาบาลคนใหม่" : "ระบุข้อมูลแอดมินโรงพยาบาล",
                  description: replacement
                    ? "โรงพยาบาลนี้ยังไม่มีแอดมินโรงพยาบาลที่ใช้งานได้ แอดมินคนใหม่จะจัดการเจ้าหน้าที่ อสม. และเครือข่ายของโรงพยาบาลเอง"
                    : "กรอกข้อมูลแอดมินโรงพยาบาลคนแรกและเลือกวิธีส่งมอบคำเชิญ",
                  initialFocusRef: inviteeNationalIdRef,
                  returnFocusTarget,
                }}
                submitLabel="ส่งคำเชิญ"
                submitVariant="primary"
              >
                <ChildOwnerInviteeFields idPrefix={`parent-owner-${hospital.id}`} nationalIdRef={inviteeNationalIdRef} />
              </ChildOwnerInvitationForm>
            )}
          </div>
        ) : null}
      </Panel>
    </section>
  );
}
