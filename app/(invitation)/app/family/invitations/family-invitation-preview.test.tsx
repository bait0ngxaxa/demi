import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { CaregiverInvitationPreviewActionState } from "@/modules/family/transport/action-state";
import { accountCreationLegalViewFixture } from "../../../../../tests/support/legal-fixtures";

const harness = vi.hoisted(() => ({
  preview: { status: "LOADING" } as CaregiverInvitationPreviewActionState,
  snapshot: { status: "READY", token: "a".repeat(43) } as { status: string; token?: string },
  effects: [] as Array<() => unknown>,
  getSnapshot: undefined as (() => unknown) | undefined,
  previewAction: vi.fn(), accept: vi.fn(), reject: vi.fn(),
}));
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  // Only the preview state is driven by the harness; flags and counters keep their initial values.
  useState: (initial: unknown) => [
    initial && typeof initial === "object" && "status" in initial && initial.status === "LOADING"
      ? harness.preview
      : initial,
    vi.fn(),
  ],
  useEffect: (effect: () => unknown) => { harness.effects.push(effect); },
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => {
    harness.getSnapshot = getSnapshot;
    return harness.snapshot;
  },
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/modules/family/transport/server-actions", () => ({
  previewCaregiverInvitationAction: harness.previewAction,
  acceptCaregiverInvitationAction: harness.accept,
  rejectCaregiverInvitationAction: harness.reject,
}));

import { FamilyInvitationPreview } from "./family-invitation-preview";
import { metadata } from "./page";
import { CAREGIVER_RESOURCE_ACCEPTANCE_TEXTS } from "@/modules/family/domain/caregiver-sharing-contract";
import { personNameMarkup } from "../../../../../tests/support/person-name-markup";

function render(): string { return renderToStaticMarkup(<FamilyInvitationPreview legal={accountCreationLegalViewFixture()} />); }

describe("invitation client fragment and preview boundary (Node/SSR)", () => {
  beforeEach(() => {
    vi.clearAllMocks(); harness.effects = [];
    harness.snapshot = { status: "READY", token: "a".repeat(43) };
    harness.preview = { status: "LOADING" };
    harness.previewAction.mockResolvedValue({ status: "INVALID", message: "ไม่พบคำเชิญหรือคำเชิญไม่พร้อมใช้งาน" });
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each(["a".repeat(43), "malformed", "%invalid"])("validates and strips the fragment once on hydration: %s", (fragment) => {
    const replaceState = vi.fn();
    vi.stubGlobal("window", { location: { hash: `#${fragment}`, pathname: "/app/family/invitations", search: "" }, history: { replaceState } });
    render();
    harness.effects[0]?.();
    harness.effects[0]?.();
    expect(replaceState).toHaveBeenCalledExactlyOnceWith(null, "", "/app/family/invitations");
    expect(harness.getSnapshot?.()).toEqual(fragment === "a".repeat(43) ? { status: "READY", token: fragment } : { status: "INVALID" });
    expect(metadata).toMatchObject({ referrer: "no-referrer", robots: { index: false, follow: false } });
  });

  it("shows the same unavailable message for malformed fragment and generic server failure", () => {
    harness.snapshot = { status: "INVALID" };
    const malformed = render();
    expect(malformed).toContain("ไม่พบคำเชิญหรือคำเชิญไม่พร้อมใช้งาน");
    expect(malformed).not.toContain("กำลังตรวจสอบคำเชิญ");
    harness.snapshot = { status: "READY", token: "a".repeat(43) };
    harness.preview = { status: "INVALID", message: "ไม่พบคำเชิญหรือคำเชิญไม่พร้อมใช้งาน" };
    const unavailable = render();
    expect(unavailable).toContain("ไม่พบคำเชิญหรือคำเชิญไม่พร้อมใช้งาน");
    expect(unavailable).not.toContain("ยอมรับคำเชิญเป็นผู้ดูแล");
    expect(unavailable).not.toContain("สมชาย");
  });

  it("retains login guidance without Patient identity", () => {
    harness.preview = { status: "NEEDS_LOGIN", message: "กรุณาเข้าสู่ระบบด้วยบัญชีผู้รับคำเชิญ" };
    expect(render()).toContain(`href="/login#${"a".repeat(43)}"`);
    expect(render()).not.toContain("สมชาย");
  });

  it("shows an account-creation form with self-asserted name guidance", () => {
    harness.preview = {
      status: "NEEDS_ACCOUNT",
      invitation: {
        expiresAt: "2026-10-02T00:00:00Z",
        patientDisplayName: "สมชาย ใจดี",
        acceptanceContractVersion: "family-delegation-v1",
        requestedSharing: { relationshipLabel: null, appointmentHospitalCount: 0, appointmentHospitalNames: null, resources: [] },
      },
    };
    const markup = render();
    expect(markup).toContain("สร้างบัญชีผู้ดูแล");
    expect(markup).toContain("เลขบัตรประชาชน 13 หลัก");
    // LG-D4/LG-D6: the required Terms + Privacy box, and no consent toggles for a caregiver account.
    expect(markup).toMatch(/<input[^>]*required=""[^>]*name="acceptLegal"|<input[^>]*name="acceptLegal"[^>]*required=""/u);
    expect(markup).not.toContain('name="consent.');
    expect(markup).toContain("ผู้ป่วยจะเห็นชื่อนี้ในรายการครอบครัว");
    expect(markup).toContain("สร้างบัญชีและตอบรับคำเชิญ");
    expect(markup).toContain("มีบัญชีแล้ว เข้าสู่ระบบ");
    expect(markup).toContain(`href="/login#${"a".repeat(43)}"`);
  });

  it.each(["PENDING", "ACCEPTED", "REJECTED", "REVOKED", "EXPIRED"] as const)("keeps bounded recipient %s preview and never mutates on render/preview", async (invitationStatus) => {
    harness.preview = { status: "READY", invitation: { invitationStatus, patientDisplayName: "สมชาย ใจดี", expiresAt: "2026-10-02T00:00:00Z", acceptanceContractVersion: "family-delegation-v1", requestedSharing: { relationshipLabel: null, appointmentHospitalCount: 0, appointmentHospitalNames: null, resources: [] } } };
    const markup = render();
    // A used invitation has nothing to decide, so it shows no name; only a pending one says whose it is.
    expect(markup.includes(personNameMarkup("สมชาย ใจดี"))).toBe(invitationStatus === "PENDING");
    expect(markup.includes("ยอมรับคำเชิญเป็นผู้ดูแล")).toBe(invitationStatus === "PENDING");
    harness.effects[1]?.();
    await Promise.resolve();
    expect(harness.previewAction).toHaveBeenCalledWith("a".repeat(43));
    expect(harness.accept).not.toHaveBeenCalled();
    expect(harness.reject).not.toHaveBeenCalled();
  });
  it("AF-5: lists the exact acceptance text of every requested scope; the public preview counts Hospitals without naming them", () => {
    const requestedSharing = { relationshipLabel: "บุตร", appointmentHospitalCount: 2, appointmentHospitalNames: null, resources: ["PROFILE_SUMMARY" as const] };
    harness.preview = { status: "NEEDS_ACCOUNT", invitation: { expiresAt: "2026-10-02T00:00:00Z", patientDisplayName: "สมชาย ใจดี", acceptanceContractVersion: "family-delegation-v1", requestedSharing } };
    const publicMarkup = render();
    for (const text of ["บุตร", "เมื่อตอบรับ คุณจะได้รับสิทธิ์ดูข้อมูลต่อไปนี้", "2 หน่วยบริการที่ผู้ป่วยเลือก", "90 วันย้อนหลัง", "ข้อมูลทั่วไป", "อายุ ชื่อ อสม. ที่ดูแล"]) expect(publicMarkup).toContain(text);

    harness.preview = { status: "READY", invitation: { invitationStatus: "PENDING", patientDisplayName: "สมชาย ใจดี", expiresAt: "2026-10-02T00:00:00Z",
      acceptanceContractVersion: "family-delegation-v1", requestedSharing: { ...requestedSharing, appointmentHospitalNames: ["รพ.สต. บ้านใหม่", "โรงพยาบาลแม่ข่าย"] } } };
    expect(render()).toContain("นัดหมาย: รพ.สต. บ้านใหม่, โรงพยาบาลแม่ข่าย");
  });
  it("states that accepting the invitation is the consent to the listed scopes, above the list and the accept action", () => {
    const requestedSharing = { relationshipLabel: null, appointmentHospitalCount: 0, appointmentHospitalNames: null, resources: ["MEDICATION" as const] };
    harness.preview = { status: "READY", invitation: { invitationStatus: "PENDING", patientDisplayName: "สมชาย ใจดี", expiresAt: "2026-10-02T00:00:00Z",
      acceptanceContractVersion: "family-delegation-v1", requestedSharing } };
    const markup = render();
    const heading = markup.indexOf("เมื่อตอบรับ คุณจะได้รับสิทธิ์ดูข้อมูลต่อไปนี้");
    expect(heading).toBeGreaterThan(-1);
    expect(heading).toBeLessThan(markup.indexOf(CAREGIVER_RESOURCE_ACCEPTANCE_TEXTS.MEDICATION));
    expect(markup.indexOf(CAREGIVER_RESOURCE_ACCEPTANCE_TEXTS.MEDICATION)).toBeLessThan(markup.indexOf("ยอมรับคำเชิญเป็นผู้ดูแล"));
  });
});
