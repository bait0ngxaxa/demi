// @vitest-environment jsdom
// Form ↔ server contract: the appointment form posts exactly what CREATE_FORM_FIELDS /
// RESCHEDULE_FORM_FIELDS, their parsers and the request schemas accept.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { appointmentCreateRequestSchema, appointmentRescheduleRequestSchema } from "@/modules/appointments/schemas/appointment-schemas";
import {
  buildCreateInput,
  buildRescheduleInput,
  CREATE_FORM_FIELDS,
  RESCHEDULE_FORM_FIELDS,
} from "@/modules/appointments/transport/appointment-form-input";

import {
  captureSubmittedFormData,
  clickButton,
  clickElement,
  expectFormContract,
  installFormContractEnvironment,
  interactWithForm,
  setFieldValue,
  settleForm,
  submitForm,
} from "../../../../../../tests/support/form-contract";

const actions = vi.hoisted(() => ({
  create: vi.fn(),
  reschedule: vi.fn(),
  search: vi.fn(),
  router: { push: vi.fn(), refresh: vi.fn() },
}));

vi.mock("next/navigation", () => ({ usePathname: () => null, useRouter: () => actions.router, unstable_rethrow: vi.fn() }));
vi.mock("@/modules/appointments/transport/server-actions", () => ({
  createAppointmentAction: actions.create,
  rescheduleAppointmentAction: actions.reschedule,
}));
vi.mock("@/modules/appointments/transport/assignee-search-actions", () => ({
  searchAppointmentOsmCandidatesAction: actions.search,
  searchAppointmentResponsibleMembersAction: actions.search,
}));

import { AppointmentForm } from "./appointment-form";

const ids = {
  relationship: "11111111-1111-4111-8111-111111111111",
  appointment: "22222222-2222-4222-8222-222222222222",
  nonce: "33333333-3333-4333-8333-333333333333",
  assignee: "66666666-6666-4666-8666-666666666666",
  rescheduleRequest: "44444444-4444-4444-8444-444444444444",
};
const common = {
  currentOsmAssignee: null,
  patient: {
    patientHospitalRelationshipId: ids.relationship,
    displayName: "สมชาย ผู้ป่วย",
    hospitalNumber: "HN-001",
    hospital: { id: "55555555-5555-4555-8555-555555555555", name: "โรงพยาบาล ก" },
  },
  relationshipId: ids.relationship,
  selectedOsm: null,
  selectedResponsible: null,
};
const existing = {
  appointmentId: ids.appointment,
  type: "FOLLOW_UP" as const,
  scheduledAt: "2026-11-20T02:00:00.000Z",
  durationMinutes: 30,
  locationType: null,
  locationDetail: null,
  note: null,
  responsibleUserId: null,
  assignedOsmUserId: null,
  serviceCode: null,
  updatedAt: "2026-11-10T03:00:00.000Z",
};

beforeAll(() => {
  installFormContractEnvironment();
});

beforeEach(() => {
  vi.clearAllMocks();
  actions.search.mockResolvedValue({
    status: "OK", items: [{ id: ids.assignee, displayName: "สมหญิง" }], page: 1, totalPages: 1, hasPreviousPage: false, hasNextPage: false,
  });
  actions.create.mockResolvedValue({ status: "IDLE" });
  actions.reschedule.mockResolvedValue({ status: "IDLE" });
});

function fillDetails(container: HTMLElement): void {
  setFieldValue(container.querySelector("#appointment-scheduled-at"), "2026-11-25T09:30");
  setFieldValue(container.querySelector("#appointment-duration"), "45");
  setFieldValue(container.querySelector("#appointment-location-detail"), "ห้องตรวจ 3");
  setFieldValue(container.querySelector("#appointment-note"), "งดอาหารก่อนเจาะเลือด");
  const form = container.querySelector("form");
  submitForm(form, form?.querySelector<HTMLButtonElement>('button[type="submit"]'));
}

describe("Appointment form ↔ appointment server actions", () => {
  it("create posts every create field", async () => {
    const payload = await captureSubmittedFormData({
      render: () => <AppointmentForm {...common} mode="create" submissionNonce={ids.nonce} />,
      action: actions.create,
      interact: fillDetails,
    });

    expect(expectFormContract(payload, { fields: CREATE_FORM_FIELDS, notPosted: ["confirmWarnings"], parse: buildCreateInput, schema: appointmentCreateRequestSchema }))
      .toMatchObject({ scheduledAt: "2026-11-25T09:30:00+07:00", durationMinutes: 45, locationDetail: "ห้องตรวจ 3", serviceCode: null });
  });

  it("create with a service posts the service code and its type", async () => {
    const payload = await captureSubmittedFormData({
      render: () => <AppointmentForm {...common} mode="create" submissionNonce={ids.nonce} />,
      action: actions.create,
      interact: (container) => {
        const service = container.querySelector<HTMLSelectElement>("#appointment-service");
        setFieldValue(service, service?.options[1]?.value ?? "");
        fillDetails(container);
      },
    });

    const parsed = expectFormContract(payload, { fields: CREATE_FORM_FIELDS, notPosted: ["confirmWarnings"], parse: buildCreateInput, schema: appointmentCreateRequestSchema });
    expect(parsed).toMatchObject({ serviceCode: expect.any(String) });
  });

  it("reschedule posts the appointment version and no service code", async () => {
    const payload = await captureSubmittedFormData({
      render: () => <AppointmentForm {...common} appointment={existing} mode="reschedule" />,
      action: actions.reschedule,
      interact: fillDetails,
    });

    expect(expectFormContract(payload, {
      fields: RESCHEDULE_FORM_FIELDS,
      notPosted: ["rescheduleRequestId", "confirmWarnings"],
      parse: buildRescheduleInput,
      schema: appointmentRescheduleRequestSchema,
    })).toMatchObject({ appointmentId: ids.appointment, expectedUpdatedAt: existing.updatedAt, durationMinutes: 45 });
  });

  it("reschedule from a patient request also posts the request", async () => {
    const payload = await captureSubmittedFormData({
      render: () => (
        <AppointmentForm
          {...common}
          appointment={existing}
          mode="reschedule"
          reschedulePreferredDates={["2026-11-25"]}
          rescheduleReason="ติดธุระ"
          rescheduleRequestId={ids.rescheduleRequest}
        />
      ),
      action: actions.reschedule,
      interact: fillDetails,
    });

    expect(expectFormContract(payload, { fields: RESCHEDULE_FORM_FIELDS, notPosted: ["confirmWarnings"], parse: buildRescheduleInput, schema: appointmentRescheduleRequestSchema }))
      .toMatchObject({ rescheduleRequestId: ids.rescheduleRequest });
  });
});

describe("the entered values stay after the time is refused", () => {
  const refused = { status: "ERROR", code: "INVALID_INPUT", message: "วันเวลานัดต้องเป็นเวลาในอนาคต" };

  function fieldValues(container: HTMLElement): Record<string, string> {
    return Object.fromEntries([...container.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('[id^="appointment-"]')]
      .filter((field) => "value" in field && field.id !== "")
      .map((field) => [field.id, field.value]));
  }

  it("create keeps every field and shows the message", async () => {
    actions.create.mockResolvedValue(refused);
    await interactWithForm({
      render: () => <AppointmentForm {...common} mode="create" submissionNonce={ids.nonce} />,
      interact: async (container) => {
        setFieldValue(container.querySelector("#appointment-type"), "ASSESSMENT");
        setFieldValue(container.querySelector("#appointment-location-type"), "OTHER");
        fillDetails(container);
        const entered = fieldValues(container);
        await settleForm();

        expect(container.querySelector('[role="alert"]')?.textContent).toContain(refused.message);
        expect(fieldValues(container)).toEqual(entered);
        expect(entered).toMatchObject({
          "appointment-scheduled-at": "2026-11-25T09:30", "appointment-type": "ASSESSMENT", "appointment-location-type": "OTHER",
        });
      },
    });
  });

  it("a reschedule request whose preferred time has passed is submitted, refused with the message, and keeps that time", async () => {
    actions.reschedule.mockResolvedValue(refused);
    const passed = "2026-01-05T02:30:00.000Z";
    const payload = await captureSubmittedFormData({
      render: () => (
        <AppointmentForm
          {...common}
          appointment={{ ...existing, scheduledAt: passed }}
          mode="reschedule"
          reschedulePreferredDates={[passed]}
          rescheduleReason="ติดธุระ"
          rescheduleRequestId={ids.rescheduleRequest}
        />
      ),
      action: actions.reschedule,
      interact: async (container) => {
        const time = container.querySelector<HTMLInputElement>("#appointment-scheduled-at");
        expect(time?.value).toBe("2026-01-05T09:30");
        // No native limit: it would also block editing the note of an overdue appointment.
        expect(time?.hasAttribute("min")).toBe(false);
        const form = container.querySelector("form");
        submitForm(form, form?.querySelector<HTMLButtonElement>('button[type="submit"]'));
        await settleForm();
        expect(container.querySelector('[role="alert"]')?.textContent).toContain(refused.message);
        expect(time?.value).toBe("2026-01-05T09:30");
      },
    });
    expect(payload.get("scheduledAt")).toBe("2026-01-05T09:30:00+07:00");
  });
});

describe("what is missing is said at its field", () => {
  const save = "บันทึกนัดหมาย";
  const kind = (container: HTMLElement, value: string): Element | null => container.querySelector(`input[name="appointment-assignee-kind"][value="${value}"]`);
  const shown = (container: HTMLElement): (string | null)[] => [...container.querySelectorAll(".text-danger")].map((error) => error.textContent);

  it("a missing date keeps the button usable and sends nothing", async () => {
    await interactWithForm({
      render: () => <AppointmentForm {...common} mode="create" submissionNonce={ids.nonce} />,
      interact: async (container) => {
        clickButton(container, save);
        await settleForm();
        expect(shown(container)).toEqual(["กรุณาเลือกวันและเวลานัดหมาย"]);
        expect(document.activeElement).toBe(container.querySelector("#appointment-scheduled-at"));
      },
    });
    expect(actions.create).not.toHaveBeenCalled();
  });

  it.each([
    ["STAFF", "responsibleUserId", "กรุณาเลือกเจ้าหน้าที่ หรือเลือก “ยังไม่ระบุผู้รับผิดชอบ”"],
    ["OTHER_OSM", "assignedOsmUserId", "กรุณาเลือก อสม. หรือเลือก “ยังไม่ระบุผู้รับผิดชอบ”"],
  ])("%s without a person is refused until someone is chosen", async (value, field, message) => {
    const payload = await captureSubmittedFormData({
      render: () => <AppointmentForm {...common} mode="create" submissionNonce={ids.nonce} />,
      action: actions.create,
      interact: async (container) => {
        clickElement(kind(container, value));
        await settleForm();
        setFieldValue(container.querySelector("#appointment-scheduled-at"), "2026-11-25T09:30");
        clickButton(container, save);
        await settleForm();
        expect(actions.create).not.toHaveBeenCalled();
        expect(shown(container)).toEqual([message]);
        expect(document.activeElement).toBe(container.querySelector('input[type="search"]'));

        clickElement(container.querySelector(`input[type="radio"][value="${ids.assignee}"]`));
        expect(shown(container)).toEqual([]);
        clickButton(container, save);
      },
    });
    expect(payload.get(field)).toBe(ids.assignee);
  });

  it("nobody responsible is a valid choice", async () => {
    const payload = await captureSubmittedFormData({
      render: () => <AppointmentForm {...common} mode="create" submissionNonce={ids.nonce} />,
      action: actions.create,
      interact: async (container) => {
        setFieldValue(container.querySelector("#appointment-scheduled-at"), "2026-11-25T09:30");
        clickElement(kind(container, "STAFF"));
        clickButton(container, save);
        await settleForm();
        clickElement(kind(container, "NONE"));
        expect(shown(container)).toEqual([]);
        clickButton(container, save);
      },
    });
    expect([payload.get("responsibleUserId"), payload.get("assignedOsmUserId")]).toEqual(["", ""]);
  });

  it("shows the server's refusal at the field", async () => {
    actions.create.mockResolvedValue({
      status: "ERROR", code: "INVALID_INPUT", message: "ยังไม่ได้บันทึก กรุณาแก้ช่องที่แจ้งไว้", fieldErrors: { scheduledAt: "วันเวลานัดต้องเป็นเวลาในอนาคต" },
    });
    await interactWithForm({
      render: () => <AppointmentForm {...common} mode="create" submissionNonce={ids.nonce} />,
      interact: async (container) => {
        fillDetails(container);
        await settleForm();
        const time = container.querySelector("#appointment-scheduled-at");
        expect(time?.closest("label")?.textContent).toContain("วันเวลานัดต้องเป็นเวลาในอนาคต");
        expect(document.activeElement).toBe(time);
      },
    });
  });
});

describe("Appointment form actions (StickyActionBar)", () => {
  function renderForm(element: React.JSX.Element): Document {
    return new DOMParser().parseFromString(renderToStaticMarkup(element), "text/html");
  }

  it.each([
    ["create", <AppointmentForm {...common} key="create" mode="create" submissionNonce={ids.nonce} />, `/app/patients/${ids.relationship}/appointments`],
    ["reschedule", <AppointmentForm {...common} appointment={existing} key="reschedule" mode="reschedule" />, `/app/patients/${ids.relationship}/appointments/${ids.appointment}`],
  ])("%s keeps the submit button inside the form, after the review panel, with the cancel link", (_mode, element, cancelHref) => {
    const document = renderForm(element);
    const form = document.querySelector("form");
    const bar = form?.lastElementChild;
    const submit = bar?.querySelector<HTMLButtonElement>('button[type="submit"]');

    expect(bar?.classList.contains("app-sticky-action-bar")).toBe(true);
    expect(submit).not.toBeNull();
    expect(submit?.hasAttribute("form")).toBe(false);
    expect(form?.querySelectorAll('button[type="submit"]')).toHaveLength(1);
    expect([...(bar?.querySelectorAll("a") ?? [])].map((link) => [link.textContent, link.getAttribute("href")])).toEqual([["ยกเลิก", cancelHref]]);
    expect(bar?.previousElementSibling?.textContent).toContain("ตรวจสอบก่อนบันทึก");
  });

  it.each([
    ["a new appointment from the picker", <AppointmentForm {...common} key="picker" mode="create" returnTo="/app/appointments" submissionNonce={ids.nonce} />, `/app/appointments?hospitalId=${common.patient.hospital.id}`],
    ["a new appointment from the history", <AppointmentForm {...common} key="history" mode="create" submissionNonce={ids.nonce} />, `/app/patients/${ids.relationship}/appointments`],
    ["a reschedule", <AppointmentForm {...common} appointment={existing} key="reschedule" mode="reschedule" />, `/app/patients/${ids.relationship}/appointments/${ids.appointment}`],
    ["a reschedule for a request", <AppointmentForm {...common} appointment={existing} key="request" mode="reschedule" rescheduleRequestId={ids.rescheduleRequest} />, `/app/patients/${ids.relationship}/appointments/${ids.appointment}`],
  ])("Cancel and Close of %s open the same page", (_name, element, expected) => {
    const document = renderForm(element);
    const cancel = [...document.querySelectorAll("a")].find((link) => link.textContent === "ยกเลิก");
    // Close is the last linked breadcrumb (PageHeader).
    const close = [...document.querySelectorAll('nav[aria-label="ลำดับหน้า"] a')].at(-1);
    expect([cancel?.getAttribute("href"), close?.getAttribute("href")]).toEqual([expected, expected]);
  });
});

describe("Overlapping appointments: warn, then confirm", () => {
  const needsConfirmation = () => ({
    status: "NEEDS_CONFIRMATION",
    warnings: [{
      code: "APPOINTMENT_OVERLAP", assigneeBusy: true, patientBusy: false,
      startsAt: "2026-11-25T02:30:00.000Z", endsAt: "2026-11-25T03:00:00.000Z",
    }],
  });
  const warningText = "ผู้รับผิดชอบคนนี้มีนัดอื่น 25 พฤศจิกายน 2569 09:30–10:00 น.";
  const payloads = (action: typeof actions.create): Record<string, unknown>[] =>
    action.mock.calls.map((call) => Object.fromEntries((call[1] as FormData).entries()));

  it.each(["create", "reschedule"] as const)("%s confirms with the same form and identity", async (mode) => {
    const action = actions[mode];
    action.mockImplementationOnce(async () => needsConfirmation());
    await interactWithForm({
      render: () => mode === "create"
        ? <AppointmentForm {...common} mode="create" submissionNonce={ids.nonce} />
        : <AppointmentForm {...common} appointment={existing} mode="reschedule" />,
      interact: async (container) => {
        fillDetails(container);
        await settleForm();
        expect(container.querySelectorAll("dialog")).toHaveLength(1);
        expect(container.querySelector("dialog")?.textContent).toContain(warningText);
        expect(container.querySelector("form [role='alert']")).toBeNull();
        expect(actions.router.refresh).not.toHaveBeenCalled();
        clickButton(container, "ยืนยันนัดแม้เวลาซ้อน");
        await settleForm();
        expect(container.querySelector("dialog")).toBeNull();
      },
    });

    const [first, second] = payloads(action);
    expect(first).not.toHaveProperty("confirmWarnings");
    expect(second).toEqual({ ...first, confirmWarnings: "true" });
  });

  it("goes back to the time with every value kept, and checks a changed time again", async () => {
    actions.create.mockImplementation(async () => needsConfirmation());
    await interactWithForm({
      render: () => <AppointmentForm {...common} mode="create" submissionNonce={ids.nonce} />,
      interact: async (container) => {
        fillDetails(container);
        await settleForm();
        clickButton(container, "กลับไปแก้ไข");
        const time = container.querySelector<HTMLInputElement>("#appointment-scheduled-at");
        expect(document.activeElement).toBe(time);
        expect(time?.value).toBe("2026-11-25T09:30");
        expect(container.querySelector<HTMLTextAreaElement>("#appointment-note")?.value).toBe("งดอาหารก่อนเจาะเลือด");

        setFieldValue(time, "2026-11-25T11:00");
        const form = container.querySelector("form");
        submitForm(form, form?.querySelector<HTMLButtonElement>('button[type="submit"]'));
        await settleForm();
        expect(container.querySelectorAll("dialog")).toHaveLength(1);
      },
    });
    expect(payloads(actions.create)[1]).toMatchObject({ scheduledAt: "2026-11-25T11:00:00+07:00" });
    expect(payloads(actions.create)[1]).not.toHaveProperty("confirmWarnings");
  });
});
