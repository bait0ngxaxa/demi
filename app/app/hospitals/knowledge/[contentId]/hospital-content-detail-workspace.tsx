"use client";

import { HospitalContentCategory, HospitalContentStatus } from "@prisma/client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type FormEvent, type MouseEvent } from "react";

import { Alert } from "@/components/ui/alert";
import { CharacterCount } from "@/components/ui/character-count";
import { Button, buttonClassName } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { notify } from "@/components/ui/notify";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  HOSPITAL_CONTENT_CATEGORY_LABELS,
  HOSPITAL_CONTENT_IMAGE_LIMIT_MESSAGE,
  HOSPITAL_CONTENT_STATUS_LABELS,
  HOSPITAL_CONTENT_STATUS_VARIANTS,
  HOSPITAL_CONTENT_TITLE_MAX_CODE_UNITS,
} from "@/modules/hospital-content/domain/hospital-content";
import type { HospitalContentDetailProjection } from "@/modules/hospital-content/types/hospital-content-projections";
import type {
  HospitalContentField,
  HospitalContentMutationActionState,
  HospitalContentReadActionState,
} from "@/modules/hospital-content/transport/action-state";
import {
  archiveHospitalContentAction,
  editHospitalContentDraftAction,
  publishHospitalContentAction,
  readHospitalContentCurrentAction,
  withdrawHospitalContentAction,
} from "@/modules/hospital-content/transport/server-actions";
import { SESSION_EXPIRED_MESSAGE, isSessionExpired } from "@/shared/errors/session-expired";
import { HospitalContentImageManager } from "../hospital-content-image-manager";

type ContentDraft = {
  title: string;
  body: string;
  category: HospitalContentCategory;
  sourceText: string;
};

type ContentDetailConfirmationIntent =
  | { kind: "LEAVE"; href: string }
  | { kind: "LIFECYCLE"; command: "PUBLISH" | "WITHDRAW" | "ARCHIVE"; description: string };
type ContentPendingAction = "SAVE_DRAFT" | "LOAD_CURRENT" | "PUBLISH" | "WITHDRAW" | "ARCHIVE";

function toDraft(content: HospitalContentDetailProjection): ContentDraft {
  return {
    title: content.title,
    body: content.body,
    category: content.category,
    sourceText: content.sourceText ?? "",
  };
}

function valuesMatchDraft(content: HospitalContentDetailProjection, draft: ContentDraft): boolean {
  return content.title === draft.title
    && content.body === draft.body
    && content.category === draft.category
    && (content.sourceText ?? "") === draft.sourceText;
}

function formatPublisherTime(value: string | null): string {
  if (!value) return "ยังไม่เคยเผยแพร่";
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(new Date(value));
}

function messageForState(state: HospitalContentMutationActionState): string | null {
  if (state.status === "IDLE" || state.status === "SUCCESS") return null;
  if (state.status === "UNCONFIRMED") return "ยังยืนยันผลไม่ได้ เก็บข้อมูลในหน้านี้ไว้แล้ว กรุณาโหลดข้อมูลปัจจุบันก่อนดำเนินการต่อ";
  if (state.code === "VALIDATION" && state.message === HOSPITAL_CONTENT_IMAGE_LIMIT_MESSAGE) return state.message;
  if (state.code === "VALIDATION") return "ตรวจสอบหัวข้อ เนื้อหา หมวดหมู่ และแหล่งข้อมูลอีกครั้ง";
  if (state.code === "CONFLICT") return "รายการเปลี่ยนแปลงแล้ว กรุณาโหลดข้อมูลปัจจุบันและตรวจสอบก่อนบันทึกอีกครั้ง";
  if (isSessionExpired(state)) return state.message;
  if (state.code === "FORBIDDEN" || state.code === "NOT_FOUND") return "ไม่สามารถจัดการรายการนี้ได้ สิทธิ์อาจเปลี่ยนแปลงแล้ว";
  return "ระบบไม่พร้อมดำเนินการ ข้อมูลที่แก้ไขยังอยู่ในหน้านี้";
}

function fieldMessage(state: HospitalContentMutationActionState, field: HospitalContentField): string {
  return state.status === "ERROR" ? state.fieldErrors?.[field] ?? "" : "";
}

type ContentMutationCommand = "SAVE_DRAFT" | "PUBLISH" | "WITHDRAW" | "ARCHIVE";

/** A success is announced only when its outcome is the one this command asked for, for this content. */
function contentNotice(
  command: ContentMutationCommand,
  contentId: string,
  result: HospitalContentMutationActionState,
): { level: "success" | "warning" | "error"; message: string } | null {
  if (result.status === "SUCCESS") {
    if (result.result.content.id !== contentId) return null;
    if (command === "SAVE_DRAFT" && result.result.outcome === "UPDATED") return { level: "success", message: "บันทึกฉบับร่างแล้ว" };
    if (command === "PUBLISH" && result.result.outcome === "PUBLISHED") return { level: "success", message: "เผยแพร่เนื้อหาแล้ว" };
    if (command === "WITHDRAW" && result.result.outcome === "WITHDRAWN") return { level: "success", message: "ถอนการเผยแพร่เนื้อหาแล้ว" };
    if (command === "ARCHIVE" && result.result.outcome === "ARCHIVED") return { level: "success", message: "เก็บเนื้อหาเข้าคลังแล้ว" };
    return null;
  }
  if (result.status === "ERROR" && result.code === "CONFLICT") {
    return { level: "warning", message: "เนื้อหาเปลี่ยนแปลงแล้ว กรุณาตรวจสอบฉบับล่าสุด" };
  }
  if (result.status === "ERROR" && result.code === "FORBIDDEN" && !isSessionExpired(result)) {
    return { level: "error", message: "ไม่มีสิทธิ์จัดการเนื้อหาของโรงพยาบาลนี้" };
  }
  return null;
}

export function HospitalContentDetailWorkspace({
  content: initialContent,
}: {
  content: HospitalContentDetailProjection;
}): React.JSX.Element {
  const router = useRouter();
  const [current, setCurrent] = useState<HospitalContentDetailProjection | null>(initialContent);
  const [draft, setDraft] = useState<ContentDraft>(() => toDraft(initialContent));
  const [mutationState, setMutationState] = useState<HospitalContentMutationActionState>({ status: "IDLE" });
  const [readState, setReadState] = useState<HospitalContentReadActionState | null>(null);
  const [pendingAction, setPendingAction] = useState<ContentPendingAction | null>(null);
  const [reviewCurrent, setReviewCurrent] = useState<HospitalContentDetailProjection | null>(null);
  const [localPreview, setLocalPreview] = useState(false);
  const [confirmationIntent, setConfirmationIntent] = useState<ContentDetailConfirmationIntent | null>(null);
  const [navigationBlockedWhilePending, setNavigationBlockedWhilePending] = useState(false);
  const [reconciliationRequired, setReconciliationRequired] = useState(false);
  const [accessRevoked, setAccessRevoked] = useState(false);
  const [isPending, startTransition] = useTransition();
  const requestGeneration = useRef(0);
  const mountedRef = useRef(false);
  const mutationInFlightRef = useRef(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const categoryRef = useRef<HTMLSelectElement>(null);
  const sourceRef = useRef<HTMLInputElement>(null);

  const dirty = current !== null && !valuesMatchDraft(current, draft);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  function announce(command: ContentMutationCommand, contentId: string, result: HospitalContentMutationActionState): void {
    const notice = mountedRef.current ? contentNotice(command, contentId, result) : null;
    if (notice) notify[notice.level](notice.message);
  }

  useEffect(() => {
    if (isPending || mutationState.status !== "ERROR" || mutationState.code !== "VALIDATION") return;
    const control = mutationState.fieldErrors?.title
      ? titleRef.current
      : mutationState.fieldErrors?.body
        ? bodyRef.current
        : mutationState.fieldErrors?.category
          ? categoryRef.current
          : mutationState.fieldErrors?.sourceText
            ? sourceRef.current
            : null;
    if (control && !control.disabled) control.focus();
  }, [isPending, mutationState]);

  useEffect(() => {
    if (!dirty && !reconciliationRequired && !isPending) return;
    const beforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty, reconciliationRequired, isPending]);

  function leavePage(event: MouseEvent<HTMLAnchorElement>): void {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!dirty && !reconciliationRequired && !isPending) return;

    event.preventDefault();
    if (isPending) {
      setNavigationBlockedWhilePending(true);
      return;
    }

    const anchor = event.currentTarget;
    setConfirmationIntent({ kind: "LEAVE", href: `${anchor.pathname}${anchor.search}${anchor.hash}` });
  }

  function handleEdit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!current || current.status !== HospitalContentStatus.DRAFT || !dirty || isPending || reconciliationRequired || accessRevoked || mutationInFlightRef.current) return;
    setNavigationBlockedWhilePending(false);
    mutationInFlightRef.current = true;
    const savedDraft = draft;
    const expectedUpdatedAt = current.expectedUpdatedAt;
    const contentId = current.id;
    const generation = ++requestGeneration.current;
    setMutationState({ status: "IDLE" });
    setReadState(null);
    setPendingAction("SAVE_DRAFT");
    startTransition(async () => {
      try {
        const result = await editHospitalContentDraftAction({
          contentId,
          expectedUpdatedAt,
          title: savedDraft.title,
          body: savedDraft.body,
          category: savedDraft.category,
          sourceText: savedDraft.sourceText === "" ? null : savedDraft.sourceText,
        });
        if (generation !== requestGeneration.current) return;
        setMutationState(result);
        if (result.status === "SUCCESS") {
          setCurrent(result.result.content);
          setDraft(toDraft(result.result.content));
          setReviewCurrent(null);
          setReconciliationRequired(false);
          setLocalPreview(false);
        } else if (result.status === "UNCONFIRMED" || (result.status === "ERROR" && result.code === "CONFLICT")) {
          setReconciliationRequired(true);
          setReviewCurrent(null);
        } else if (result.status === "ERROR" && !isSessionExpired(result) && (result.code === "FORBIDDEN" || result.code === "NOT_FOUND")) {
          setAccessRevoked(true);
        }
        announce("SAVE_DRAFT", contentId, result);
      } catch {
        if (generation !== requestGeneration.current) return;
        setMutationState({ status: "UNCONFIRMED" });
        setReconciliationRequired(true);
        setReviewCurrent(null);
      } finally {
        mutationInFlightRef.current = false;
        if (generation === requestGeneration.current) setPendingAction(null);
      }
    });
  }

  function requestLifecycleConfirmation(
    command: "PUBLISH" | "WITHDRAW" | "ARCHIVE",
    confirmMessage: string,
  ): void {
    if (!current || isPending || reconciliationRequired || accessRevoked) return;
    if (command === "PUBLISH" && (current.status !== HospitalContentStatus.DRAFT || dirty)) return;
    if (command === "WITHDRAW" && current.status !== HospitalContentStatus.PUBLISHED) return;
    if (command === "ARCHIVE" && current.status === HospitalContentStatus.ARCHIVED) return;
    const confirmedMessage = command === "ARCHIVE" && dirty
      ? `${confirmMessage} ข้อมูลที่แก้ไขแต่ยังไม่บันทึกจะไม่ถูกบันทึกและจะถูกทิ้ง`
      : confirmMessage;
    setConfirmationIntent({ kind: "LIFECYCLE", command, description: confirmedMessage });
  }

  function executeLifecycle(command: "PUBLISH" | "WITHDRAW" | "ARCHIVE"): void {
    if (!current || isPending || reconciliationRequired || accessRevoked || mutationInFlightRef.current) return;
    setNavigationBlockedWhilePending(false);
    mutationInFlightRef.current = true;
    const contentId = current.id;
    const expectedUpdatedAt = current.expectedUpdatedAt;
    const generation = ++requestGeneration.current;
    setMutationState({ status: "IDLE" });
    setReadState(null);
    setPendingAction(command);
    startTransition(async () => {
      try {
        const input = { contentId, expectedUpdatedAt };
        const result = command === "PUBLISH"
          ? await publishHospitalContentAction(input)
          : command === "WITHDRAW"
            ? await withdrawHospitalContentAction(input)
            : await archiveHospitalContentAction(input);
        if (generation !== requestGeneration.current) return;
        setMutationState(result);
        if (result.status === "SUCCESS") {
          setCurrent(result.result.content);
          setDraft(toDraft(result.result.content));
          setReconciliationRequired(false);
          setReviewCurrent(null);
          setConfirmationIntent(null);
        } else if (result.status === "UNCONFIRMED" || (result.status === "ERROR" && result.code === "CONFLICT")) {
          setReconciliationRequired(true);
          setReviewCurrent(null);
        } else if (result.status === "ERROR" && !isSessionExpired(result) && (result.code === "FORBIDDEN" || result.code === "NOT_FOUND")) {
          setAccessRevoked(true);
          setConfirmationIntent(null);
        } else {
          setConfirmationIntent(null);
        }
        announce(command, contentId, result);
      } catch {
        if (generation !== requestGeneration.current) return;
        setMutationState({ status: "UNCONFIRMED" });
        setReconciliationRequired(true);
        setReviewCurrent(null);
      } finally {
        mutationInFlightRef.current = false;
        if (generation === requestGeneration.current) setPendingAction(null);
      }
    });
  }

  function confirmPendingIntent(): void {
    const intent = confirmationIntent;
    if (!intent || isPending) return;

    if (intent.kind === "LEAVE") {
      setConfirmationIntent(null);
      router.push(intent.href);
      return;
    }

    executeLifecycle(intent.command);
  }

  function cancelPendingIntent(): void {
    setConfirmationIntent(null);
  }

  function loadCurrent(): void {
    if (!current || isPending) return;
    setNavigationBlockedWhilePending(false);
    const contentId = current.id;
    const generation = ++requestGeneration.current;
    setReadState(null);
    setReviewCurrent(null);
    setPendingAction("LOAD_CURRENT");
    startTransition(async () => {
      try {
        const result = await readHospitalContentCurrentAction(contentId);
        if (generation !== requestGeneration.current) return;
        setReadState(result);
        if (result.status === "SUCCESS") {
          setReviewCurrent(result.content);
        } else if (result.status === "FORBIDDEN" || result.status === "NOT_FOUND") {
          setAccessRevoked(true);
        }
      } catch {
        if (generation === requestGeneration.current) setReadState({ status: "UNAVAILABLE" });
      } finally {
        if (generation === requestGeneration.current) setPendingAction(null);
      }
    });
  }

  function useCurrentAsDraft(): void {
    if (!reviewCurrent) return;
    setCurrent(reviewCurrent);
    setDraft(toDraft(reviewCurrent));
    setMutationState({ status: "IDLE" });
    setReadState(null);
    setReviewCurrent(null);
    setReconciliationRequired(false);
    setLocalPreview(false);
  }

  function reapplyLocalDraft(): void {
    if (!reviewCurrent || reviewCurrent.status !== HospitalContentStatus.DRAFT) return;
    setCurrent(reviewCurrent);
    setMutationState({ status: "IDLE" });
    setReadState(null);
    setReviewCurrent(null);
    setReconciliationRequired(false);
  }

  const confirmationTitle = confirmationIntent?.kind === "LEAVE"
    ? "ออกจากหน้านี้หรือไม่"
    : confirmationIntent?.command === "PUBLISH"
      ? "เผยแพร่เนื้อหานี้หรือไม่"
      : confirmationIntent?.command === "WITHDRAW"
        ? "ถอนการเผยแพร่หรือไม่"
        : "เก็บเนื้อหานี้เข้าคลังถาวรหรือไม่";
  const confirmationDescription = confirmationIntent?.kind === "LEAVE"
    ? reconciliationRequired
      ? "มีข้อมูลที่ยังไม่ได้บันทึกหรือผลการดำเนินการที่ต้องตรวจสอบ ระบบจะไม่ส่งคำขอซ้ำให้อัตโนมัติ"
      : "มีข้อมูลที่ยังไม่ได้บันทึก ต้องการออกจากหน้านี้และทิ้งข้อมูลในหน้านี้หรือไม่"
    : confirmationIntent?.description;
  const confirmationLabel = confirmationIntent?.kind === "LEAVE"
    ? "ออกจากหน้านี้"
    : confirmationIntent?.command === "PUBLISH"
      ? "เผยแพร่"
      : confirmationIntent?.command === "WITHDRAW"
        ? "ถอนการเผยแพร่"
        : "เก็บถาวร";
  const confirmationVariant = confirmationIntent?.kind === "LEAVE" || confirmationIntent?.command === "ARCHIVE"
    ? "destructive"
    : "default";
  const pendingAnnouncement = pendingAction === "SAVE_DRAFT"
    ? "กำลังบันทึกฉบับร่าง..."
    : pendingAction === "LOAD_CURRENT"
      ? "กำลังโหลดข้อมูลปัจจุบัน..."
      : pendingAction === "PUBLISH"
        ? "กำลังเผยแพร่เนื้อหา..."
        : pendingAction === "WITHDRAW"
          ? "กำลังถอนการเผยแพร่..."
          : pendingAction === "ARCHIVE"
            ? "กำลังเก็บเนื้อหาเข้าคลังถาวร..."
            : null;
  const confirmationDetails = confirmationIntent?.kind === "LIFECYCLE" && reconciliationRequired ? (
    <Alert role="alert" variant="warning">
      {messageForState(mutationState) ?? "ยังยืนยันผลไม่ได้ กรุณาโหลดข้อมูลปัจจุบันก่อนดำเนินการต่อ"}
    </Alert>
  ) : null;
  const confirmationDialog = (
    <ConfirmDialog
      confirmDisabled={confirmationIntent?.kind === "LIFECYCLE" && (reconciliationRequired || accessRevoked)}
      confirmLabel={confirmationLabel}
      confirmVariant={confirmationVariant}
      description={confirmationDescription}
      details={confirmationDetails}
      onCancel={cancelPendingIntent}
      onConfirm={confirmPendingIntent}
      open={confirmationIntent !== null}
      pending={isPending}
      title={confirmationTitle}
    />
  );

  if (accessRevoked || !current) {
    return (
      <div className="max-w-4xl">
        <PageHeader
          onBreadcrumbClick={leavePage}
          breadcrumbs={[{ label: "หน้าหลัก", href: "/app" }, { label: "ข่าวสารและความรู้", href: "/app/hospitals/knowledge" }]}
          title="ข่าวสารและความรู้"
        />
        <Alert className="mt-6" variant="warning">
          <p className="font-semibold">ไม่สามารถแสดงข้อมูลของรายการนี้ได้</p>
          <p className="mt-1">สิทธิ์หรือรายการอาจเปลี่ยนแปลงแล้ว กรุณาเปิดหน้ารายการเพื่อตรวจสอบอีกครั้ง</p>
        </Alert>
        <Link className={`${buttonClassName({ variant: "secondary" })} mt-4`} href="/app/hospitals/knowledge" onClick={leavePage}>กลับไปรายการ</Link>
        {navigationBlockedWhilePending && isPending ? (
          <Alert className="mt-4" variant="warning">กรุณารอให้ระบบบันทึกหรือตรวจสอบข้อมูลเสร็จก่อนออกจากหน้านี้</Alert>
        ) : null}
        {confirmationDialog}
      </div>
    );
  }

  const listHref = `/app/hospitals/knowledge?hospitalId=${encodeURIComponent(current.hospital.id)}`;
  const serverPreview = !dirty;
  const previewDraft = serverPreview ? toDraft(current) : draft;
  const successMessage = mutationState.status === "SUCCESS"
    ? mutationState.result.outcome === "UPDATED"
      ? "บันทึกฉบับร่างแล้ว"
      : mutationState.result.outcome === "NOOP"
        ? "ข้อมูลฉบับร่างเป็นปัจจุบันแล้ว ไม่มีการเปลี่ยนแปลง"
        : mutationState.result.outcome === "PUBLISHED"
          ? "เผยแพร่เนื้อหาแล้ว"
          : mutationState.result.outcome === "WITHDRAWN"
            ? "ถอนการเผยแพร่แล้ว เนื้อหากลับเป็นฉบับร่าง"
            : "เก็บเนื้อหาเข้าคลังแล้ว"
    : null;

  return (
    <div className="max-w-4xl">
      <PageHeader
        onBreadcrumbClick={leavePage}
        breadcrumbs={[
          { label: "หน้าหลัก", href: "/app" },
          { label: "ข่าวสารและความรู้", href: listHref },
          { label: current.title },
        ]}
        description="ดูแลเนื้อหาปัจจุบันของโรงพยาบาล"
        title="ข่าวสารและความรู้"
      />

      {navigationBlockedWhilePending && isPending ? (
        <Alert className="mt-4" variant="warning">
          กรุณารอให้ระบบบันทึกหรือตรวจสอบข้อมูลเสร็จก่อนออกจากหน้านี้
        </Alert>
      ) : null}

      <div aria-live="polite" className="sr-only">
        {/* Outcomes are announced by their Toast or their own Alert, so this region only reports progress. */}
        {isPending ? pendingAnnouncement ?? "กำลังปรับปรุงเนื้อหา..." : ""}
      </div>

      {successMessage ? (
        <Alert className="mt-5" role={mutationState.status === "SUCCESS" && mutationState.result.outcome === "NOOP" ? "status" : "none"} variant="success">
          {successMessage}
        </Alert>
      ) : null}
      {mutationState.status === "UNCONFIRMED" ? (
        <Alert className="mt-5" variant="warning">
          <p className="font-semibold">ยังยืนยันผลการดำเนินการไม่ได้</p>
          <p className="mt-1">ข้อมูลที่แก้ไขและรุ่นที่ส่งครั้งแรกยังอยู่ในหน้านี้ กรุณาโหลดข้อมูลปัจจุบันก่อน ระบบจะไม่ส่งคำขอซ้ำให้อัตโนมัติ</p>
        </Alert>
      ) : null}
      {mutationState.status === "ERROR" ? (
        <Alert className="mt-5" variant={mutationState.code === "VALIDATION" ? "warning" : "danger"}>
          <p className="font-semibold">{messageForState(mutationState)}</p>
        </Alert>
      ) : null}

      {reconciliationRequired ? (
        <Panel aria-labelledby="hospital-content-reconcile-heading" className="mt-5">
          <h2 className="font-semibold text-text" id="hospital-content-reconcile-heading">ตรวจสอบรายการปัจจุบันก่อนดำเนินการต่อ</h2>
          <p className="mt-2 text-sm leading-6 text-text-muted">ข้อมูลเดิมที่กำลังแก้ไขยังอยู่แยกจากรายการล่าสุด ระบบไม่รวมข้อมูลหรือส่งซ้ำให้อัตโนมัติ</p>
          <Button className="mt-4" disabled={isPending} loading={isPending} onClick={loadCurrent} type="button" variant="secondary">
            {isPending ? "กำลังโหลดข้อมูล..." : "โหลดข้อมูลปัจจุบัน"}
          </Button>
          {readState?.status === "UNAUTHENTICATED" ? <Alert className="mt-4" variant="warning">{SESSION_EXPIRED_MESSAGE}</Alert> : null}
          {readState?.status === "UNAVAILABLE" ? <Alert className="mt-4" variant="danger">โหลดข้อมูลปัจจุบันไม่สำเร็จ กรุณาลองใหม่</Alert> : null}
          {readState?.status === "NOT_FOUND" || readState?.status === "FORBIDDEN" ? <Alert className="mt-4" variant="warning">ไม่พบรายการหรือไม่มีสิทธิ์ดูข้อมูลปัจจุบัน</Alert> : null}
          {reviewCurrent ? (
            <div className="mt-5 border-t border-border pt-5">
              <h3 className="font-semibold text-text">ข้อมูลปัจจุบันจากระบบ</h3>
              <p className="mt-2 break-words font-medium text-text">{reviewCurrent.title}</p>
              <StatusBadge className="mt-3" variant={HOSPITAL_CONTENT_STATUS_VARIANTS[reviewCurrent.status]}>{HOSPITAL_CONTENT_STATUS_LABELS[reviewCurrent.status]}</StatusBadge>
              <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-text">{reviewCurrent.body}</p>
              <Button className="mt-4" disabled={isPending} onClick={useCurrentAsDraft} type="button" variant="secondary">ใช้ข้อมูลปัจจุบันเริ่มแก้ไข</Button>
              {reviewCurrent.status === HospitalContentStatus.DRAFT ? (
                <Button className="mt-4 sm:ml-3" disabled={isPending} onClick={reapplyLocalDraft} type="button" variant="secondary">นำแบบร่างเดิมมาแก้ต่อจากรุ่นปัจจุบัน</Button>
              ) : null}
            </div>
          ) : null}
          {dirty ? (
            <div className="mt-5 border-t border-border pt-5">
              <h3 className="font-semibold text-text">แบบร่างเดิมที่ยังไม่ได้บันทึก</h3>
              <p className="mt-2 break-words text-text">{draft.title}</p>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-text">{draft.body}</p>
            </div>
          ) : null}
        </Panel>
      ) : null}

      <Panel aria-labelledby="hospital-content-detail-heading" className="mt-6">
        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h2 className="break-words text-xl font-semibold text-text" id="hospital-content-detail-heading">{current.hospital.name}</h2>
          </div>
          <StatusBadge variant={HOSPITAL_CONTENT_STATUS_VARIANTS[current.status]}>{HOSPITAL_CONTENT_STATUS_LABELS[current.status]}</StatusBadge>
        </div>


        {current.status !== HospitalContentStatus.DRAFT ? (
          <Button className="mt-5" disabled={isPending} onClick={() => setLocalPreview((value) => !value)} type="button" variant="secondary">
            {localPreview ? "ซ่อนตัวอย่าง" : "ดูตัวอย่างปัจจุบัน"}
          </Button>
        ) : null}

        {current.status === HospitalContentStatus.DRAFT ? (
          <form className="mt-6 space-y-5" noValidate onSubmit={handleEdit}>
            <div className="min-w-0">
              <label className="type-label mb-2 block text-text" htmlFor="hospital-content-title">หัวข้อ</label>
              <input
                aria-describedby="hospital-content-title-description hospital-content-title-error"
                aria-invalid={Boolean(mutationState.status === "ERROR" && mutationState.fieldErrors?.title)}
                className="type-control min-h-12 w-full max-w-full rounded-control border border-border-strong bg-surface px-4 py-2 text-text focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2 aria-invalid:border-danger"
                disabled={isPending || reconciliationRequired}
                id="hospital-content-title"
                maxLength={1_000}
                ref={titleRef}
                value={draft.title}
                onChange={(event) => {
                  const nextValue = event.currentTarget.value;
                  setDraft((value) => ({ ...value, title: nextValue }));
                }}
              />
              <CharacterCount className="mt-2" id="hospital-content-title-description" max={HOSPITAL_CONTENT_TITLE_MAX_CODE_UNITS} value={draft.title} />
              <p className="mt-1 min-h-6 text-sm leading-6 text-danger" id="hospital-content-title-error">{fieldMessage(mutationState, "title")}</p>
            </div>
            <div className="min-w-0">
              <label className="type-label mb-2 block text-text" htmlFor="hospital-content-body">เนื้อหา</label>
              <textarea
                aria-describedby="hospital-content-body-description hospital-content-body-error"
                aria-invalid={Boolean(mutationState.status === "ERROR" && mutationState.fieldErrors?.body)}
                className="type-control min-h-72 w-full max-w-full resize-y rounded-control border border-border-strong bg-surface px-4 py-3 text-text focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2 aria-invalid:border-danger"
                disabled={isPending || reconciliationRequired}
                id="hospital-content-body"
                maxLength={24_000}
                ref={bodyRef}
                value={draft.body}
                onChange={(event) => {
                  const nextValue = event.currentTarget.value;
                  setDraft((value) => ({ ...value, body: nextValue }));
                }}
              />
              <p className="mt-2 text-sm leading-6 text-text-muted" id="hospital-content-body-description">ข้อความธรรมดา ไม่รองรับ Markdown หรือ HTML</p>
              <p className="mt-1 min-h-6 text-sm leading-6 text-danger" id="hospital-content-body-error">{fieldMessage(mutationState, "body")}</p>
            </div>
            <div className="min-w-0">
              <label className="type-label mb-2 block text-text" htmlFor="hospital-content-category">หมวดหมู่</label>
              <select
                aria-describedby="hospital-content-category-description hospital-content-category-error"
                aria-invalid={Boolean(mutationState.status === "ERROR" && mutationState.fieldErrors?.category)}
                className="type-control min-h-12 w-full max-w-full rounded-control border border-border-strong bg-surface px-4 py-2 text-text focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2 aria-invalid:border-danger"
                disabled={isPending || reconciliationRequired}
                id="hospital-content-category"
                ref={categoryRef}
                value={draft.category}
                onChange={(event) => {
                  const nextValue = event.currentTarget.value as HospitalContentCategory;
                  setDraft((value) => ({ ...value, category: nextValue }));
                }}
              >
                {Object.values(HospitalContentCategory).map((category) => <option key={category} value={category}>{HOSPITAL_CONTENT_CATEGORY_LABELS[category]}</option>)}
              </select>
              <p className="mt-2 text-sm leading-6 text-text-muted" id="hospital-content-category-description">เลือกหนึ่งหมวดหมู่ก่อนบันทึก</p>
              <p className="mt-1 min-h-6 text-sm leading-6 text-danger" id="hospital-content-category-error">{fieldMessage(mutationState, "category")}</p>
            </div>
            <div className="min-w-0">
              <label className="type-label mb-2 block text-text" htmlFor="hospital-content-source">แหล่งข้อมูล/อ้างอิง</label>
              <input
                aria-describedby="hospital-content-source-description hospital-content-source-error"
                aria-invalid={Boolean(mutationState.status === "ERROR" && mutationState.fieldErrors?.sourceText)}
                className="type-control min-h-12 w-full max-w-full rounded-control border border-border-strong bg-surface px-4 py-2 text-text focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2 aria-invalid:border-danger"
                disabled={isPending || reconciliationRequired}
                id="hospital-content-source"
                maxLength={2_000}
                ref={sourceRef}
                value={draft.sourceText}
                onChange={(event) => {
                  const nextValue = event.currentTarget.value;
                  setDraft((value) => ({ ...value, sourceText: nextValue }));
                }}
              />
              <p className="mt-2 text-sm leading-6 text-text-muted" id="hospital-content-source-description">ข้อความอ้างอิงหนึ่งรายการ ไม่ทำเป็นลิงก์</p>
              <p className="mt-1 min-h-6 text-sm leading-6 text-danger" id="hospital-content-source-error">{fieldMessage(mutationState, "sourceText")}</p>
            </div>
            <div className="flex flex-col gap-3 border-t border-border pt-5 sm:flex-row sm:items-center sm:justify-between">
              <Button disabled={isPending} onClick={() => setLocalPreview((value) => !value)} type="button" variant="secondary">{localPreview ? "ซ่อนตัวอย่าง" : "ดูตัวอย่าง"}</Button>
              <Button disabled={!dirty || isPending || reconciliationRequired} loading={isPending} type="submit">{isPending ? "กำลังบันทึก..." : "บันทึกฉบับร่าง"}</Button>
            </div>
          </form>
        ) : (
          <dl className="mt-6 grid min-w-0 gap-5">
            <div className="min-w-0">
              <dt className="text-sm text-text-muted">หัวข้อ</dt>
              <dd className="mt-1 break-words text-lg font-semibold text-text">{current.title}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-sm text-text-muted">เนื้อหา</dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-base leading-7 text-text">{current.body}</dd>
            </div>
            <div>
              <dt className="text-sm text-text-muted">หมวดหมู่</dt>
              <dd className="mt-1 text-text">{HOSPITAL_CONTENT_CATEGORY_LABELS[current.category]}</dd>
            </div>
            {current.sourceText !== null ? (
              <div className="min-w-0">
                <dt className="text-sm text-text-muted">แหล่งข้อมูล/อ้างอิง</dt>
                <dd className="mt-1 break-all text-text">{current.sourceText}</dd>
              </div>
            ) : null}
          </dl>
        )}

        {localPreview ? (
          <section aria-labelledby="hospital-content-preview-heading" className="mt-6 border-t border-border pt-5">
            <h3 className="font-semibold text-text" id="hospital-content-preview-heading">{dirty ? "ตัวอย่างข้อมูลที่ยังไม่บันทึก" : `ตัวอย่างปัจจุบัน · ${HOSPITAL_CONTENT_STATUS_LABELS[current.status]}`}</h3>
            <p className="mt-1 break-words text-sm text-text-muted">{current.hospital.name}</p>
            <p className="mt-4 break-words text-lg font-semibold text-text">{previewDraft.title}</p>
            <p className="mt-3 whitespace-pre-wrap break-words text-base leading-7 text-text">{previewDraft.body}</p>
            <p className="mt-3 text-sm text-text-muted">หมวดหมู่: {HOSPITAL_CONTENT_CATEGORY_LABELS[previewDraft.category]}</p>
            {previewDraft.sourceText.trim() ? <p className="mt-3 break-all text-sm leading-6 text-text"><span className="font-semibold">แหล่งข้อมูล/อ้างอิง: </span>{previewDraft.sourceText}</p> : null}
          </section>
        ) : null}

        <dl className="mt-6 grid min-w-0 gap-x-6 gap-y-3 border-t border-border pt-5 text-sm sm:grid-cols-2">
          <div><dt className="text-text-muted">เผยแพร่ครั้งแรก</dt><dd className="mt-1 break-words text-text">{formatPublisherTime(current.firstPublishedAt)}</dd></div>
          <div><dt className="text-text-muted">เผยแพร่ล่าสุด</dt><dd className="mt-1 break-words text-text">{formatPublisherTime(current.latestPublishedAt)}</dd></div>
        </dl>
      </Panel>

      {current.status === HospitalContentStatus.DRAFT ? <HospitalContentImageManager contentId={current.id} imageIds={current.imageIds} /> : null}

      <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Link className={buttonClassName({ variant: "ghost" })} href={listHref} onClick={leavePage}>กลับไปรายการ</Link>
        {!reconciliationRequired ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
            {current.status === HospitalContentStatus.DRAFT ? (
              <Button
                disabled={isPending || dirty}
                onClick={() => requestLifecycleConfirmation("PUBLISH", "เผยแพร่เนื้อหาฉบับปัจจุบันหรือไม่ ต้องบันทึกและตรวจสอบแบบร่างก่อน")}
                type="button"
                variant="primary"
              >
                เผยแพร่
              </Button>
            ) : null}
            {current.status === HospitalContentStatus.PUBLISHED ? (
              <Button
                disabled={isPending}
                onClick={() => requestLifecycleConfirmation("WITHDRAW", "ถอนการเผยแพร่และเปลี่ยนกลับเป็นฉบับร่างหรือไม่")}
                type="button"
                variant="secondary"
              >
                ถอนการเผยแพร่เพื่อแก้ไข
              </Button>
            ) : null}
            {current.status !== HospitalContentStatus.ARCHIVED ? (
              <Button
                disabled={isPending}
                onClick={() => requestLifecycleConfirmation("ARCHIVE", "เก็บเนื้อหานี้เข้าคลังถาวรหรือไม่ หลังจากนั้นจะไม่สามารถแก้ไขหรือคืนสถานะได้")}
                type="button"
                variant="danger"
              >
                เก็บถาวร
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {confirmationDialog}
    </div>
  );
}
