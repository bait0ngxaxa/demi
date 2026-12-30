import assert from "node:assert/strict";
import { z } from "zod";
import { fixtures } from "./fixtures.mjs";
import { ROUTES } from "../mobile-layout-routes.mjs";

export const profiles = { desktop: { width: 1920, height: 1080 }, mobile: { width: 390, height: 844 } };
const device = z.enum(["desktop", "mobile"]);
const text = z.string().trim().min(1);
const thai = text.regex(/[ก-๙]/u);
const locator = z.strictObject({
  role: z.enum(["link", "button", "heading", "textbox", "combobox", "checkbox", "text", "label", "status", "testId"]),
  name: text,
  level: z.literal(2).optional(),
  group: thai.optional(),
  question: z.number().int().positive().max(5).optional(),
  mobile: text.optional(),
  scope: z.enum(["main", "mobileNavigation", "timeline", "dialog", "reviewedPath", "followupSummary", "backButton"]).optional(),
});
const state = z.strictObject({ path: text, visible: locator, search: text.optional(), requireStep: z.literal(true).optional(), query: z.union([z.strictObject({ step: text }), z.strictObject({ instrument: z.enum(["PAM", "PROMS"]) })]).optional(), value: z.string().optional() }).refine(s => !(s.search && s.query) && (!s.requireStep || s.query?.step));
const step = z
  .strictObject({
    heading: thai.max(45),
    description: thai.max(120),
    target: locator,
    action: z.enum(["navigate", "click", "fill", "schedule", "today", "select", "scroll", "wait", "instruction"]),
    value: text.optional(),
    mobileOnly: z.boolean().optional(),
    capture: z.enum(["serviceDate", "assessmentDate", "baselineDate", "followupDate", "targetDate", "routineDate", "schedule"]).optional(),
    byLabel: z.boolean().optional(),
    expected: state,
    spotlight: z.boolean().default(true),
    cursor: z.boolean().default(true),
    seconds: z.number().min(2).max(60).optional(),
  })
  .refine(s => {
    if (s.action === "schedule") return ["schedule", "targetDate"].includes(s.capture);
    if (s.action === "today") return s.capture === "routineDate";
    return !s.capture || (s.action === "instruction" && s.target.role === "label" &&
      ["serviceDate", "assessmentDate", "baselineDate", "followupDate"].includes(s.capture));
  })
  .refine((s) => !s.byLabel || s.action === "select")
  .refine((s) => ["fill", "select"].includes(s.action) === (s.value !== undefined));

export const schema = z
  .strictObject({
    id: text.regex(/^[a-z][a-z0-9-]+$/u),
    title: thai,
    category: thai,
    purpose: thai,
    prerequisite: thai,
    outcome: thai,
    caution: thai,
    role: z.enum(["MEMBER", "PATIENT", "OSM"]),
    devices: z
      .array(device)
      .min(1)
      .refine((a) => new Set(a).size === a.length),
    fixture: z.enum(Object.keys(fixtures)),
    initial: state,
    warmup: z.array(z.strictObject({ path: text, visible: locator })).optional(),
    steps: z.array(step).min(1),
    completion: state,
  })
  .refine(s => ![s.initial, ...(s.warmup ?? [])].some(x => x.path.includes("[created]")))
  .refine(s => [s.completion, ...s.steps.map(x => x.expected)].every(x =>
    !x.path.includes("[created]") || ["staff-book", "staff-request", "osm-home"].includes(s.fixture)))
  .refine((s) => fixtures[s.fixture].roles.includes(s.role))
  .refine(s => fixtures[s.fixture].stage !== "visit" ||
    [s.initial, ...(s.warmup ?? []), s.completion, ...s.steps.map(step => step.expected)].every(state =>
      ["/app", "/app/appointments", "/app/patients/[rel]/appointments/[aid]"].includes(state.path)))
  .refine((s) =>
    [s.initial, ...(s.warmup ?? []), s.completion, ...s.steps.map((x) => x.expected)].every((x) =>
      (s.fixture === "osm-home" && ["/app/patients/[rel]/appointments/new", "/app/patients/[rel]/appointments/[created]"].includes(x.path)) ||
      (s.role === "OSM" && ["/app/appointments", "/app/patients/[rel]/baseline"].includes(x.path)) ||
      (s.role === "OSM" && /^\/app\/patients\/\[rel\]\/programs\/\[pid\]\/rounds\/[23467]$/u.test(x.path)) ||
      (s.role === "MEMBER" && [
        "/app/patients/[rel]/programs/[pid]/rounds/4", "/app/patients/[rel]/programs/[pid]/rounds/3", "/app/patients/[rel]/programs/[pid]/followups/new",
        "/app/patients/[rel]/programs/[pid]/goals/new", "/app/patients/[rel]/programs/[pid]", "/app/patients/[rel]/programs/[pid]/rounds", "/app/patients/[rel]/programs/[pid]/report",
        "/app/patients/[rel]/screenings/new", "/app/services", "/app/patients/[rel]/programs/[pid]/rounds/2", "/app/patients/[rel]/programs/[pid]/rounds/6", "/app/patients/[rel]/programs/[pid]/rounds/7", "/app/patients/[rel]/programs/[pid]/rounds/1",
        "/app/patients/[rel]/appointments", "/app/patients/[rel]/appointments/new",
        "/app/patients/[rel]/appointments/[aid]/edit", "/app/patients/[rel]/appointments/[created]",
        "/app/hospitals/reporting", "/app/patients/service-requests", "/app/patients/[rel]/assignment", "/app/appointments", "/app/patients/[rel]/appointments/[aid]",
      ].includes(x.path)) ||
      ROUTES.some((r) => r.path === x.path && (r.role === s.role ||
        // The audit samples this shared detail page as OWNER. MEMBER has direct read scope (ADR-0026).
        (s.role === "MEMBER" && r.role === "OWNER" && ["/app/patients/[rel]", "/app/patients/[rel]/baseline"].includes(r.path)))),
    ),
  );

/** @returns {number} */
export function readingTime({ heading, description, seconds }) {
  return 1000 * (seconds ?? Math.max(4, Math.ceil((heading.length + description.length) / 14)));
}

/** @returns {string[]} */
export function parseArgs(args, scenario) {
  assert(
    args.length === 4 &&
      args[0] === "--scenario" &&
      args[1] === scenario.id &&
      args[2] === "--device" &&
      (args[3] === "all" || scenario.devices.includes(args[3])),
    "Expected --scenario <id> --device desktop|mobile|all",
  );
  return args[3] === "all" ? scenario.devices : [args[3]];
}
