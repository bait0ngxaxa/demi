// @vitest-environment jsdom
// V6: React resets a form after its `action` settles, also after an error. For a controlled radio, checkbox or select
// the DOM then shows the first rendered value while React state keeps the choice, and the next submit posts the DOM.
// Each test submits, gets an error, and checks both the visible values and the payload of a second submit.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { bookletV1GoalTemplate, BOOKLET_PLAN_TEXT } from "@/modules/goals/domain/goal-templates/booklet-v1";
import { CURRENT_INSTRUMENT_QUESTION_SETS } from "@/modules/screening/domain/question-sets";

import {
  clickButton,
  clickElement,
  findButton,
  installFormContractEnvironment,
  setFieldValue,
  settleForm,
  submitForm,
} from "../tests/support/form-contract";

const actions = vi.hoisted(() => ({
  bulkWorkforce: vi.fn(),
  provisionStaff: vi.fn(),
  retireHospitals: vi.fn(),
  createHospital: vi.fn(),
  previewHospitalFile: vi.fn(),
  createChildFacility: vi.fn(),
  classify: vi.fn(),
  goalPlan: vi.fn(),
  screening: vi.fn(),
  createDraft: vi.fn(),
  updateDraft: vi.fn(),
  createMeal: vi.fn(),
  applyHospitalFile: vi.fn(),
  transferArea: vi.fn(),
  searchTargets: vi.fn(),
  legalLookup: vi.fn(),
  assignOsm: vi.fn(),
  proposeAppointments: vi.fn(),
  proposeResource: vi.fn(),
  router: { push: vi.fn(), refresh: vi.fn(), replace: vi.fn() },
}));

vi.mock("next/navigation", () => ({
  usePathname: () => null,
  unstable_rethrow: vi.fn(),
  useRouter: () => actions.router,
}));
vi.mock("@/components/ui/notify", () => ({ notify: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/modules/workforce/transport/server-actions", () => ({
  checkExistingWorkforcePersonAction: async () => ({ status: "CLEAR" }),
  provisionHospitalMemberAction: actions.provisionStaff,
  provisionOsmAction: vi.fn(),
  provisionWorkforceBulkAction: actions.bulkWorkforce,
  regenerateWorkforceActivationAction: vi.fn(),
  startAssistedWorkforceActivationAction: vi.fn(),
}));
vi.mock("@/modules/hospital-service-areas/transport/server-actions", () => ({
  applyHospitalBulkRegistrationAction: actions.applyHospitalFile,
  searchTransferTargetsAction: actions.searchTargets,
  transferServiceAreaAction: actions.transferArea,
  createNetworkHospitalAction: actions.createHospital,
  previewHospitalBulkRegistrationAction: actions.previewHospitalFile,
  retireHospitalsAction: actions.retireHospitals,
}));
vi.mock("@/modules/patient-classification/transport/server-actions", () => ({ setPatientClassificationAction: actions.classify }));
vi.mock("@/modules/goals/transport/server-actions", () => ({
  submitGoalPlanAction: actions.goalPlan,
  submitGoalPlanForProgramAction: vi.fn(),
}));
vi.mock("@/modules/screening/transport/server-actions", () => ({ submitScreeningAction: actions.screening }));
vi.mock("@/modules/legal/transport/server-actions", () => ({
  createLegalDraftAction: actions.createDraft,
  updateLegalDraftAction: actions.updateDraft,
  lookupUserLegalHistoryAction: actions.legalLookup,
  publishLegalVersionAction: vi.fn(),
}));
vi.mock("@/modules/meals/transport/server-actions", () => ({
  createPersonalMealAction: actions.createMeal,
  updatePersonalMealAction: vi.fn(),
  deletePersonalMealAction: vi.fn(),
}));

vi.mock("@/modules/patient-assignment/transport/server-actions", () => ({
  assignOsmToPatientAction: actions.assignOsm,
  unassignOsmFromPatientAction: vi.fn(),
}));
vi.mock("@/modules/family/transport/appointment-grant-actions", () => ({
  acceptAppointmentGrantAction: vi.fn(),
  acceptResourceGrantAction: vi.fn(),
  proposeAppointmentGrantAction: actions.proposeAppointments,
  proposeResourceGrantAction: actions.proposeResource,
  revokeAppointmentGrantAction: vi.fn(),
  revokeResourceGrantAction: vi.fn(),
}));

import { NetworkMutationForm } from "@/components/hospital-network/network-mutation-form";

import { TransferServiceAreaForm } from "./app/admin/hospitals/[hospitalId]/transfer-service-area-form";
import { HospitalBulkRegistration } from "./app/admin/hospitals/hospital-bulk-registration";
import { PendingHospitalRetirement } from "./app/admin/hospitals/pending-hospital-retirement";
import { LegalDraftCreateForm, LegalDraftEditor, UserLegalHistoryLookup } from "./app/admin/legal/legal-admin-forms";
import { AppointmentSharingWorkspace } from "./app/family/appointment-sharing-workspace";
import { ChildOwnerInvitationForm } from "./app/hospitals/network/child-owner-invitation-form";
import { PatientOsmAssignmentWorkspace } from "./app/patients/[relationshipId]/assignment/patient-osm-assignment-workspace";
import { GoalPlanForm } from "./app/patients/[relationshipId]/goals/new/goal-plan-form";
import { PatientClassificationView } from "./app/patients/[relationshipId]/patient-classification-view";
import { ScreeningForm } from "./app/patients/[relationshipId]/screenings/new/screening-form";
import { MealEditor } from "./app/personal/wellness/personal-meal-controls";
import { WorkforceImportWorkspace } from "./app/workforce/workforce-import-workspace";
import { WorkforceNewWorkspace } from "./app/workforce/workforce-new-workspace";

const relationshipId = "11111111-1111-4111-8111-111111111111";
const hospital = { id: "22222222-2222-4222-8222-222222222222", name: "โรงพยาบาล ก", hospitalCode: "H-001", scope: "OWNER" as const };
const nonce = "33333333-3333-4333-8333-333333333333";
const serverTime = 1791849600000;

let container: HTMLDivElement;
let root: Root;

beforeAll(() => installFormContractEnvironment());

beforeEach(() => {
  for (const mock of Object.values(actions)) if (typeof mock === "function") mock.mockReset();
  window.sessionStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function render(node: ReactNode): Promise<void> {
  act(() => root.render(node));
  await settleForm();
}

function field<T extends HTMLElement>(selector: string): T {
  const found = container.querySelector<T>(selector);
  if (!found) throw new Error(`Missing field ${selector}`);
  return found;
}

/** Submits through the form's own submit button, like a click. */
async function submit(form: HTMLFormElement | null): Promise<void> {
  submitForm(form, form?.querySelector<HTMLButtonElement>('button[type="submit"]'));
  await settleForm();
}

async function confirmInDialog(label: string | RegExp): Promise<void> {
  clickButton(field<HTMLDialogElement>("dialog[open]"), label);
  await settleForm();
}

function payload(action: ReturnType<typeof vi.fn>, call: number): FormData {
  const formData = action.mock.calls[call]?.find((argument: unknown) => argument instanceof FormData);
  if (!(formData instanceof FormData)) throw new Error(`Call ${call} posted no FormData`);
  return formData;
}

const entries = (formData: FormData): [string, FormDataEntryValue][] => [...formData.entries()];

describe("a form keeps what the person entered when its action returns an error (V6)", () => {
  it("bulk workforce add: a second submit after a thrown request sends the same type and rows", async () => {
    actions.bulkWorkforce.mockRejectedValueOnce(new Error("connection lost"));
    actions.bulkWorkforce.mockResolvedValue({ status: "ERROR", code: "CONFLICT", message: "ทำรายการไม่ได้" });
    await render(
      <WorkforceImportWorkspace
        hospitalName={hospital.name}
        hospitals={[hospital]}
        pageInfo={{ pageSize: 25, serverTime, search: "", status: null, selfRegistration: "ALL", staffCursor: null, osmCursor: null, nextStaffCursor: null, nextOsmCursor: null } as never}
        rows={[]}
        selectedHospitalId={hospital.id}
        serverTime={serverTime}
      />,
    );
    setFieldValue(field('select[name="kind"]'), "OSM");
    await settleForm();
    setFieldValue(field('input[name="nationalId"]'), "1234567890123");
    setFieldValue(field('input[name="givenName"]'), "สมใจ");
    setFieldValue(field('input[name="familyName"]'), "ใจดี");
    setFieldValue(field('input[name="contactPhone"]'), "0812345678");
    const form = field<HTMLSelectElement>('select[name="kind"]').form;

    await submit(form);
    expect(field<HTMLSelectElement>('select[name="kind"]').value).toBe("OSM");
    await submit(form);

    expect(payload(actions.bulkWorkforce, 0).get("kind")).toBe("OSM");
    expect(entries(payload(actions.bulkWorkforce, 1))).toEqual(entries(payload(actions.bulkWorkforce, 0)));
  });

  it("bulk Hospital retirement: the selection and the reason stay after a refusal", async () => {
    actions.retireHospitals.mockResolvedValue({ status: "ERROR", code: "CONFLICT", message: "ถอนไม่ได้" });
    await render(<PendingHospitalRetirement hospitals={[
      { id: "h-1", name: "โรงพยาบาล ข", roleLabel: "แม่ข่าย" },
      { id: "h-2", name: "โรงพยาบาล ค", roleLabel: "แม่ข่าย" },
    ]} />);
    clickElement(field('input[value="h-2"]'));
    setFieldValue(field('textarea[name="reason"]'), "ลงทะเบียนซ้ำ");
    const form = field<HTMLTextAreaElement>('textarea[name="reason"]').form;

    await submit(form);
    await confirmInDialog("ถอน 1 แห่ง");
    expect(field<HTMLInputElement>('input[value="h-2"]').checked).toBe(true);
    expect(field<HTMLTextAreaElement>('textarea[name="reason"]').value).toBe("ลงทะเบียนซ้ำ");

    await submit(form);
    await confirmInDialog("ถอน 1 แห่ง");
    expect(entries(payload(actions.retireHospitals, 1))).toEqual([["hospitalId", "h-2"], ["reason", "ลงทะเบียนซ้ำ"]]);
  });

  it("bulk Hospital retirement: the selection and the reason clear after a success", async () => {
    actions.retireHospitals.mockResolvedValue({ status: "SUCCESS", message: "ถอนแล้ว" });
    await render(<PendingHospitalRetirement hospitals={[{ id: "h-1", name: "โรงพยาบาล ข", roleLabel: "แม่ข่าย" }]} />);
    clickElement(field('input[value="h-1"]'));
    setFieldValue(field('textarea[name="reason"]'), "ลงทะเบียนซ้ำ");
    await submit(field<HTMLTextAreaElement>('textarea[name="reason"]').form);
    await confirmInDialog("ถอน 1 แห่ง");

    expect(field<HTMLInputElement>('input[value="h-1"]').checked).toBe(false);
    expect(field<HTMLTextAreaElement>('textarea[name="reason"]').value).toBe("");
    expect(findButton(container, "เลือกโรงพยาบาลก่อน").disabled).toBe(true);
  });

  it("patient classification: the second submit sends the value named in the confirmation dialog", async () => {
    actions.classify.mockResolvedValue({ status: "ERROR", code: "INVALID_INPUT", message: "บันทึกไม่ได้" });
    await render(<PatientClassificationView context={{
      patient: { patientHospitalRelationshipId: relationshipId, displayName: "สมชาย ใจดี", hospitalName: hospital.name },
      current: { classification: "RISK", updatedAt: new Date("2026-10-01T00:00:00Z"), updatedByDisplayName: "เจ้าหน้าที่" },
      history: [],
      canManage: true,
    }} />);
    setFieldValue(field("#patient-classification"), "DIABETES");
    const form = field<HTMLSelectElement>("#patient-classification").form;

    await submit(form);
    await confirmInDialog("เปลี่ยนสถานะ");
    expect(field<HTMLSelectElement>("#patient-classification").value).toBe("DIABETES");

    await submit(form);
    expect(field("dialog[open]").textContent).toContain("เป็น “เบาหวาน”");
    await confirmInDialog("เปลี่ยนสถานะ");
    expect(payload(actions.classify, 1).get("classification")).toBe("DIABETES");
  });

  it("goal plan: the chosen activities and days stay visible", async () => {
    actions.goalPlan.mockResolvedValue({ status: "ERROR", code: "INVALID_INPUT", message: "บันทึกไม่ได้" });
    await render(
      <GoalPlanForm
        latestScreening={null}
        patient={{ patientHospitalRelationshipId: relationshipId, displayName: "สมชาย ใจดี", hospitalNumber: "HN-001", hospital: { id: hospital.id, name: hospital.name } }}
        planHorizon="THREE_MONTH"
        scope={{ kind: "relationship", relationshipId }}
        submissionNonce={nonce}
        template={bookletV1GoalTemplate}
      />,
    );
    const section = (legend: string): HTMLFieldSetElement => {
      const found = [...container.querySelectorAll("fieldset")].find((node) => node.querySelector("legend")?.textContent === legend);
      if (!found) throw new Error(`Missing section ${legend}`);
      return found;
    };
    const activity = (legend: string, label: string): HTMLInputElement | null | undefined =>
      [...section(legend).querySelectorAll("label")].find((node) => node.textContent?.trim() === label)?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    setFieldValue(field('input[aria-label^="ฉันจะลดน้ำหนัก"]'), "3");
    setFieldValue(section(BOOKLET_PLAN_TEXT.food).querySelector("textarea"), "ลดน้ำหวาน");
    clickElement(activity(BOOKLET_PLAN_TEXT.food, "ลดหวาน") ?? null);
    setFieldValue(section(BOOKLET_PLAN_TEXT.exercise).querySelector("textarea"), "เดินหลังอาหารเย็น");
    clickElement(activity(BOOKLET_PLAN_TEXT.exercise, "เดินออกกำลังกาย") ?? null);
    const days = [...section(BOOKLET_PLAN_TEXT.food).querySelectorAll("select")].at(-1) ?? null;
    setFieldValue(days, "3");
    const form = field<HTMLFormElement>("form");

    await submit(form);
    expect(activity(BOOKLET_PLAN_TEXT.food, "ลดหวาน")?.checked).toBe(true);
    expect(activity(BOOKLET_PLAN_TEXT.exercise, "เดินออกกำลังกาย")?.checked).toBe(true);
    expect(days?.isConnected && days.value).toBe("3");

    await submit(form);
    expect(entries(payload(actions.goalPlan, 1))).toEqual(entries(payload(actions.goalPlan, 0)));
  });

  it("screening: the answers stay selected and the second submit is not blocked", async () => {
    actions.screening.mockResolvedValue({ status: "ERROR", code: "INVALID_INPUT", message: "บันทึกไม่ได้" });
    const questionSet = CURRENT_INSTRUMENT_QUESTION_SETS.PAM;
    await render(
      <ScreeningForm
        patient={{ displayName: "สมชาย ใจดี", hospitalNumber: "HN-001", hospital: { name: hospital.name } }}
        questionSet={questionSet}
        relationshipId={relationshipId}
        submissionNonce={nonce}
      />,
    );
    for (const question of questionSet.questions) clickElement(field(`input[name="${question.key}"]`));
    const form = field<HTMLFormElement>("form");

    await submit(form);
    expect(form.querySelectorAll('input[type="radio"]:checked')).toHaveLength(questionSet.questions.length);
    // `submitForm` runs native validation first, so an unselected required answer fails here.
    await submit(form);
    expect(entries(payload(actions.screening, 1))).toEqual(entries(payload(actions.screening, 0)));
  });

  it("legal draft create: the kind and the text stay", async () => {
    actions.createDraft.mockResolvedValue({ status: "ERROR", message: "ชื่อฉบับนี้มีแล้ว" });
    await render(<LegalDraftCreateForm />);
    setFieldValue(field("#legal-kind"), "PRIVACY_POLICY");
    setFieldValue(field("#legal-version-label"), "2026-12");
    setFieldValue(field("#legal-title"), "นโยบายความเป็นส่วนตัว");
    setFieldValue(field("#legal-body"), "# ข้อ 1");
    const form = field<HTMLFormElement>("form");

    await submit(form);
    expect(field<HTMLSelectElement>("#legal-kind").value).toBe("PRIVACY_POLICY");
    expect(field<HTMLTextAreaElement>("#legal-body").value).toBe("# ข้อ 1");
    await submit(form);
    expect(entries(payload(actions.createDraft, 1))).toEqual(entries(payload(actions.createDraft, 0)));
  });

  it("legal draft edit: the text stays", async () => {
    actions.updateDraft.mockResolvedValue({ status: "ERROR", message: "บันทึกไม่ได้" });
    await render(<LegalDraftEditor version={{
      id: nonce, kind: "TERMS", versionLabel: "2026-11", title: "ข้อกำหนด", body: "เดิม", isPlaceholder: false,
      status: "DRAFT", publishedAt: null, updatedAt: "2026-11-03T05:00:00.000Z", isCurrent: false,
    }} />);
    setFieldValue(field("#legal-body"), "แก้ไขแล้ว");
    const form = field<HTMLFormElement>("form");

    await submit(form);
    expect(field<HTMLTextAreaElement>("#legal-body").value).toBe("แก้ไขแล้ว");
    await submit(form);
    expect(payload(actions.updateDraft, 1).get("body")).toBe("แก้ไขแล้ว");
  });

  it("add one staff member: the delivery choice stays", async () => {
    actions.provisionStaff.mockResolvedValue({ status: "ERROR", code: "CONFLICT", message: "เพิ่มไม่ได้" });
    await render(<WorkforceNewWorkspace hospitals={[hospital]} initialKind="HOSPITAL_MEMBER" initialStep={2} selectedHospitalId={hospital.id} />);
    setFieldValue(field('input[autocomplete="given-name"]'), "สมใจ");
    setFieldValue(field('input[autocomplete="family-name"]'), "ใจดี");
    setFieldValue(field('input[inputmode="numeric"]'), "1234567890123");
    setFieldValue(field('input[autocomplete="tel"]'), "0812345678");
    setFieldValue(field("select"), "NURSE");
    await submit(field<HTMLFormElement>("form"));
    clickElement(field('input[name="delivery"][value="LATER"]'));

    await submit(field<HTMLFormElement>("form"));
    expect(field<HTMLInputElement>('input[name="delivery"][value="LATER"]').checked).toBe(true);
    await submit(field<HTMLFormElement>("form"));
    expect(payload(actions.provisionStaff, 1).get("delivery")).toBe("LATER");
  });

  it("personal meal: the chosen meal stays", async () => {
    actions.createMeal.mockResolvedValue({ status: "ERROR", message: "บันทึกไม่ได้" });
    await render(<MealEditor
      coordination={{ authority: { captureGeneration: () => 0, isCurrent: () => true } as never, isActive: () => true, onResult: vi.fn(), onPending: vi.fn(), blocked: false }}
      nonce={nonce}
      today="2026-12-31"
    />);
    const meals = [...container.querySelectorAll<HTMLInputElement>('input[name="category"]')];
    clickElement(meals[1] ?? null);
    setFieldValue(field('textarea[name="description"]'), "ข้าวกล้อง");
    const form = field<HTMLFormElement>("form");

    await submit(form);
    expect(meals[1]?.checked).toBe(true);
    await submit(form);
    expect(entries(payload(actions.createMeal, 1))).toEqual(entries(payload(actions.createMeal, 0)));
  });

  it("Hospital file check: the file stays after an error and clears after a result", async () => {
    actions.previewHospitalFile.mockResolvedValueOnce({ status: "ERROR", message: "อ่านไฟล์ไม่ได้" });
    actions.previewHospitalFile.mockResolvedValue({ status: "PREVIEW", rows: [], csvText: "name\n", submissionNonce: nonce });
    await render(<HospitalBulkRegistration submissionNonce={nonce} />);
    const input = field<HTMLInputElement>("#bulk-hospital-file");
    const reset = vi.fn();
    input.form?.addEventListener("reset", reset);
    // jsdom cannot pick a file; the native `required` rule is not what this test is about.
    input.required = false;

    await submit(input.form);
    expect(container.textContent).toContain("อ่านไฟล์ไม่ได้");
    expect(reset).not.toHaveBeenCalled();
    await submit(input.form);
    expect(reset).toHaveBeenCalledOnce();
  });
});

describe("family sharing, assignment, lookup and Hospital network forms keep what was entered", () => {
  it("family sharing proposals: both choices stay after an error and clear after a success", async () => {
    const date = new Date("2026-10-01T00:00:00Z");
    const relationship = { relationshipId, status: "ACTIVE", participant: { displayName: "สมหญิง ใจดี" }, createdAt: date, updatedAt: date };
    await render(<AppointmentSharingWorkspace
      management={{ patient: { grants: [], nextCursor: null, hospitals: [{ relationshipId: "phr-1", hospitalName: hospital.name }], nextHospitalsCursor: null }, caregiver: { grants: [], nextCursor: null } }}
      relationships={[relationship as never]}
      resources={{ patient: [], caregiver: [], availableResources: ["MEDICATION"] } as never}
    />);
    for (const [action, first, second, value] of [
      [actions.proposeAppointments, "#appointment-caregiver", "#appointment-hospital", "phr-1"],
      [actions.proposeResource, "#resource-caregiver", "#resource-kind", "MEDICATION"],
    ] as const) {
      action.mockResolvedValueOnce({ status: "ERROR", message: "แชร์ไม่ได้" }).mockResolvedValueOnce({ status: "SUCCESS", message: "เสนอสิทธิ์แล้ว" });
      setFieldValue(field(first), relationshipId);
      setFieldValue(field(second), value);
      const form = field<HTMLSelectElement>(first).form;
      await submit(form);
      expect([field<HTMLSelectElement>(first).value, field<HTMLSelectElement>(second).value]).toEqual([relationshipId, value]);
      await submit(form);
      expect([field<HTMLSelectElement>(first).value, field<HTMLSelectElement>(second).value]).toEqual(["", ""]);
    }
  });

  it("อสม. assignment: the chosen อสม. stays after an error", async () => {
    actions.assignOsm.mockResolvedValue({ status: "ERROR", code: "CONFLICT", message: "มอบหมายไม่ได้" });
    await render(<PatientOsmAssignmentWorkspace
      candidateError={null}
      candidateSearch=""
      candidates={[{ userId: "osm-1", displayName: "อสม. หนึ่ง", contactPhone: null }, { userId: "osm-2", displayName: "อสม. สอง", contactPhone: null }] as never}
      currentAssignment={{ assignmentId: "a", osmUserId: "osm-1", osmDisplayName: "อสม. หนึ่ง", contactPhone: null, assignedAt: "2026-10-01T00:00:00Z" }}
      patient={{ displayName: "สมชาย ใจดี", hospitalNumber: "HN-1", hospital } as never}
      relationshipId={relationshipId}
    />);
    setFieldValue(field('select[name="osmUserId"]'), "osm-2");
    const form = field<HTMLSelectElement>('select[name="osmUserId"]').form;
    await submit(form);
    expect(field<HTMLSelectElement>('select[name="osmUserId"]').value).toBe("osm-2");
    await submit(form);
    expect(payload(actions.assignOsm, 1).get("osmUserId")).toBe("osm-2");
  });

  it("legal history lookup: the number stays after an error", async () => {
    actions.legalLookup.mockResolvedValue({ status: "ERROR", message: "ค้นหาไม่ได้" });
    await render(<UserLegalHistoryLookup />);
    setFieldValue(field('input[name="nationalId"]'), "1101700203450");
    await submit(field<HTMLFormElement>("form"));
    expect(field<HTMLInputElement>('input[name="nationalId"]').value).toBe("1101700203450");
  });

  it("Hospital file: the confirmed row stays confirmed after an error", async () => {
    actions.previewHospitalFile.mockResolvedValue({
      status: "PREVIEW", csvText: "name\n", submissionNonce: nonce, message: null,
      rows: [{ rowNumber: 2, name: "โรงพยาบาล ข", status: "SIMILAR_NAME", similarTo: [{ source: "EXISTING", name: "โรงพยาบาล ค" }] }],
    });
    actions.applyHospitalFile.mockResolvedValue({ status: "ERROR", message: "เพิ่มไม่ได้" });
    await render(<HospitalBulkRegistration submissionNonce={nonce} />);
    const file = field<HTMLInputElement>("#bulk-hospital-file");
    file.required = false;
    await submit(file.form);
    clickElement(field('input[name="confirmRow"]'));
    const form = field<HTMLInputElement>('input[name="confirmRow"]').form;
    await submit(form);
    expect(field<HTMLInputElement>('input[name="confirmRow"]').checked).toBe(true);
    await submit(form);
    expect(payload(actions.applyHospitalFile, 1).get("confirmRow")).toBe("2");
  });

  it("Child transfer: the reason and the chosen Parent stay after an error and clear after a success", async () => {
    actions.searchTargets.mockResolvedValue({ status: "OK", items: [{ id: "parent-2", name: "โรงพยาบาลแม่ข่ายใหม่", createdAt: new Date("2026-01-01T00:00:00Z") }] });
    actions.transferArea.mockResolvedValueOnce({ status: "ERROR", code: "CONFLICT", message: "โอนไม่ได้" });
    actions.transferArea.mockResolvedValueOnce({ status: "SUCCESS", message: "โอนแล้ว" });
    await render(<TransferServiceAreaForm areaId="area-1" hospitalId={hospital.id} />);
    await act(async () => { await vi.waitFor(() => { if (!container.querySelector('input[type="radio"]')) throw new Error("no result yet"); }); });
    clickElement(field('input[type="radio"]'));
    setFieldValue(field('textarea[name="reason"]'), "ย้ายพื้นที่");
    const form = field<HTMLTextAreaElement>('textarea[name="reason"]').form;

    await submit(form);
    await confirmInDialog("โอนย้าย");
    expect(field<HTMLTextAreaElement>('textarea[name="reason"]').value).toBe("ย้ายพื้นที่");
    expect(field<HTMLInputElement>('input[type="radio"]').checked).toBe(true);

    await submit(form);
    await confirmInDialog("โอนย้าย");
    expect(field<HTMLTextAreaElement>('textarea[name="reason"]').value).toBe("");
    expect(field<HTMLInputElement>('input[type="radio"]').checked).toBe(false);
    expect(container.textContent).toContain("ยังไม่ได้เลือกแม่ข่ายปลายทาง");
  });
});

describe("shared network forms without a confirmation (V6)", () => {
  function nameForm(resetOnSuccess?: boolean): ReactNode {
    return (
      <NetworkMutationForm action={actions.createHospital} hidden={{}} resetOnSuccess={resetOnSuccess} submitLabel="บันทึก">
        <input name="name" />
      </NetworkMutationForm>
    );
  }

  it("keeps the fields after an error, and clears them after a success only when asked", async () => {
    actions.createHospital.mockResolvedValueOnce({ status: "ERROR", code: "CONFLICT", message: "ชื่อซ้ำ" });
    actions.createHospital.mockResolvedValue({ status: "SUCCESS", message: "บันทึกแล้ว" });
    await render(nameForm(true));
    setFieldValue(field('input[name="name"]'), "โรงพยาบาลใหม่");

    await submit(field<HTMLFormElement>("form"));
    expect(field<HTMLInputElement>('input[name="name"]').value).toBe("โรงพยาบาลใหม่");
    await submit(field<HTMLFormElement>("form"));
    expect(field<HTMLInputElement>('input[name="name"]').value).toBe("");
  });

  it("keeps a renamed value after a success", async () => {
    actions.createHospital.mockResolvedValue({ status: "SUCCESS", message: "บันทึกแล้ว" });
    await render(nameForm());
    setFieldValue(field('input[name="name"]'), "ชื่อใหม่");
    await submit(field<HTMLFormElement>("form"));
    expect(field<HTMLInputElement>('input[name="name"]').value).toBe("ชื่อใหม่");
  });

  it("Child OWNER invitation: keeps the fields after an error and clears them after a success", async () => {
    actions.createChildFacility.mockResolvedValueOnce({ status: "ERROR", code: "CONFLICT", message: "ชื่อซ้ำ" });
    actions.createChildFacility.mockResolvedValue({ status: "SUCCESS", message: "เชิญแล้ว", invitation: { kind: "AWAITING_ACCEPTANCE" } });
    await render(
      <ChildOwnerInvitationForm action={actions.createChildFacility} hidden={{}} submitLabel="สร้าง">
        <input name="name" />
      </ChildOwnerInvitationForm>,
    );
    setFieldValue(field('input[name="name"]'), "รพ.สต. ก");

    await submit(field<HTMLFormElement>("form"));
    expect(field<HTMLInputElement>('input[name="name"]').value).toBe("รพ.สต. ก");
    await submit(field<HTMLFormElement>("form"));
    expect(field<HTMLInputElement>('input[name="name"]').value).toBe("");
  });
});
