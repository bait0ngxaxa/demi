import { beforeEach, describe, expect, it, vi } from "vitest";

import { clearOpeners, openerOf, recordOpener, subscribeToOpeners } from "./page-opener";

const uuid = (n: number): string => `${String(n).padStart(8, "0")}-1111-4111-8111-111111111111`;
const patient = `/app/patients/${uuid(1)}`;
const otherPatient = `/app/patients/${uuid(2)}`;
const program = `${patient}/programs/${uuid(10)}`;
const rounds = `${program}/rounds`;
const appointment = `${patient}/appointments/${uuid(40)}`;
const goalPlan = `${program}/goals/${uuid(41)}`;
/** The pages of rank 5. */
const records = [
  appointment, goalPlan, `${patient}/goals/${uuid(41)}`, `${patient}/followups/${uuid(42)}`, `${program}/followups/${uuid(42)}`,
  `${patient}/screenings/${uuid(43)}`, `${program}/report`,
];
const services = "/app/services?hospitalId=H&stage=IN_PROGRAM&search=%E0%B8%AA&page=2";

beforeEach(clearOpeners);

describe("recordOpener", () => {
  it.each([
    ["the services list", services],
    ["the patient list", "/app/patients?hospitalId=H&page=3"],
    ["the assigned patients", "/app/patients/assigned?page=2"],
  ])("remembers %s with its query for every patient page", (_name, list) => {
    for (const page of [patient, rounds, program, `${rounds}/3`, `${patient}/baseline`]) {
      recordOpener(list, page);
      expect(openerOf(page)).toBe(list);
    }
  });

  it("sets the opener from any lower rank of the same patient", () => {
    for (const [from, to] of [[patient, rounds], [rounds, program], [program, `${rounds}/1`], [patient, `${patient}/baseline`], [rounds, `${rounds}/2`]] as const) {
      recordOpener(`${from}?tab=x`, to);
      expect(openerOf(to)).toBe(`${from}?tab=x`);
    }
  });

  it.each([
    "/app?hospitalId=H",
    "/app/appointments?hospitalId=H&tab=upcoming&status=SCHEDULED",
    "/app/patients/service-requests?group=ACTIVE",
    "/app/hospitals/reporting?view=programs&page=2",
    `/app/workforce/osm/${uuid(30)}?page=2`,
    `/app/users/patient/${uuid(31)}`,
  ])("remembers %s for every patient page with a rank", (from) => {
    for (const page of [patient, rounds, program, `${rounds}/3`, `${patient}/profile`, `${patient}/appointments`, ...records]) {
      recordOpener(from, page);
      expect(openerOf(page)).toBe(from);
    }
  });

  it.each(["osm", "staff"])("takes only the อสม. page of the workforce (%s)", (kind) => {
    recordOpener(`/app/workforce/${kind}/${uuid(30)}`, patient);
    expect(openerOf(patient)).toBe(kind === "osm" ? `/app/workforce/osm/${uuid(30)}` : null);
  });

  it("returns every record to the round's step, the Program, or the history list it was opened from", () => {
    for (const record of records) {
      for (const from of [`${rounds}/1?step=PAM`, program, `${patient}?tab=history`, `${patient}/goals?page=2`, `${program}/followups?cursor=c`]) {
        recordOpener(from, record);
        expect(openerOf(record)).toBe(from);
      }
    }
  });

  it("goes back to the history when the same record is opened from it later", () => {
    recordOpener(`${rounds}/2?step=GOAL_PLAN`, goalPlan);
    expect(openerOf(goalPlan)).toBe(`${rounds}/2?step=GOAL_PLAN`);
    recordOpener(`${program}/goals`, goalPlan);
    expect(openerOf(goalPlan)).toBe(`${program}/goals`);
  });

  it("uses the fallback for a record opened from another record", () => {
    for (const from of records) {
      for (const to of records.filter((record) => record !== from)) {
        recordOpener(services, from);
        recordOpener(`${rounds}/1?step=PAM`, to);
        recordOpener(from, to);
        expect(openerOf(to)).toBeNull();
        expect(openerOf(from)).toBe(services);
      }
    }
  });

  it("never makes a form the opener, and keeps the opener when leaving one", () => {
    recordOpener("/app/appointments?tab=past", appointment);
    for (const form of [`${appointment}/edit?requestId=x`, `${program}/followups/new?appointmentId=x`, `${patient}/appointments/new`]) {
      recordOpener(form, appointment);
      expect(openerOf(appointment)).toBe("/app/appointments?tab=past");
      recordOpener(form, goalPlan);
      expect(openerOf(goalPlan)).toBeNull();
    }
  });

  it("does not mix the records of two patients", () => {
    const other = `${otherPatient}/appointments/${uuid(40)}`;
    recordOpener("/app/appointments?page=1", appointment);
    recordOpener("/app/appointments?page=2", other);
    recordOpener(`${rounds}/1`, other);
    expect(openerOf(appointment)).toBe("/app/appointments?page=1");
    expect(openerOf(other)).toBeNull();
  });

  it("ends every chain at a rank-0 page or at a fallback, whatever was clicked", () => {
    const entries = [services, "/app", "/app/appointments", `/app/users/patient/${uuid(31)}`];
    const pages = [...entries, patient, rounds, program, `${rounds}/1`, `${rounds}/2`, `${patient}/baseline`, `${patient}/profile`,
      `${patient}/appointments`, `${program}/goals`, ...records, `${patient}/appointments/new`];
    // A fixed pseudo-random walk (LCG), so a failure repeats.
    let seed = 7;
    let current = services;
    for (let step = 0; step < 2_000; step += 1) {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      const next = pages[seed % pages.length] ?? services;
      recordOpener(current, next);
      current = next;
      const seen = new Set<string>();
      for (let page: string | null = current; page; page = openerOf(page)) {
        expect(seen.has(page)).toBe(false);
        seen.add(page);
      }
    }
  });

  it("changes nothing on the same page: steps, tabs and filters", () => {
    recordOpener(services, `${rounds}/3`);
    recordOpener(`${rounds}/3?step=PAM`, `${rounds}/3?step=PROMS`);
    expect(openerOf(`${rounds}/3?step=PROMS`)).toBe(services);
    recordOpener(services, "/app/services?page=3");
    expect(openerOf("/app/services")).toBeNull();
  });

  it("copies the opener between two rounds of one Program, an unknown one included", () => {
    recordOpener(services, `${rounds}/2`);
    recordOpener(`${rounds}/2`, `${rounds}/1`);
    expect(openerOf(`${rounds}/1`)).toBe(services);
    recordOpener(`${rounds}/5`, `${rounds}/1`);
    expect(openerOf(`${rounds}/1`)).toBeNull();
  });

  it("keeps what is stored when arriving from a higher rank, another page of the patient or another Program's round", () => {
    recordOpener(services, patient);
    recordOpener(services, `${rounds}/2`);
    recordOpener(`${rounds}/2`, patient);
    recordOpener(`${patient}/appointments`, patient);
    for (const from of [`${program}/followups/new?returnTo=x`, `${patient}/screenings/new`, `${patient}/baseline`, `${patient}/programs/${uuid(11)}/rounds/1`]) {
      recordOpener(from, `${rounds}/2`);
    }
    expect(openerOf(patient)).toBe(services);
    expect(openerOf(`${rounds}/2`)).toBe(services);
  });

  it("forgets the opener when arriving from anywhere else, another patient included", () => {
    for (const from of ["/app/more", "/app/appointments/new", "/app/patients/provision", "/app/workforce", "/app/users", otherPatient, `${otherPatient}/programs/${uuid(20)}/rounds`, `${otherPatient}/appointments`]) {
      recordOpener(services, `${rounds}/2`);
      recordOpener(from, `${rounds}/2`);
      expect(openerOf(`${rounds}/2`)).toBeNull();
    }
  });

  it("keeps two patients apart", () => {
    recordOpener(services, patient);
    recordOpener("/app/patients?page=4", otherPatient);
    expect(openerOf(patient)).toBe(services);
    expect(openerOf(otherPatient)).toBe("/app/patients?page=4");
  });

  it("ends at the list after patient, rounds, Program and rounds again", () => {
    recordOpener(services, patient);
    recordOpener(patient, rounds);
    recordOpener(rounds, program);
    recordOpener(program, rounds);

    const trail: string[] = [];
    for (let page: string | null = openerOf(rounds); page; page = openerOf(page)) trail.push(page);
    expect(trail).toEqual([patient, services]);
  });

  it("stores nothing for a page without a rank, or outside the patients", () => {
    for (const to of [`${patient}/evidence`, `${patient}/appointments/new`, `${appointment}/edit`, `${program}/goals/new`, "/app/patients/provision", "/app/appointments"]) {
      recordOpener(services, to);
      expect(openerOf(to)).toBeNull();
    }
  });
});

describe("the patient's and family's own pages", () => {
  const care = `/app/personal/care/${uuid(1)}`;
  const otherCare = `/app/personal/care/${uuid(2)}`;
  const ownProgram = `${care}/programs/${uuid(10)}`;
  const ownRounds = `${ownProgram}/rounds`;
  const step = `${ownRounds}/3/steps/PAM`;
  const ownAppointments = `/app/personal/appointments/${uuid(1)}`;
  const ownPlan = `${care}/goal-plans/${uuid(41)}`;
  const ownFollowup = `${care}/followups/${uuid(42)}`;
  const ownAppointment = `${ownAppointments}/${uuid(40)}`;
  const familyAppointment = `/app/family/grants/${uuid(50)}/appointments/${uuid(40)}`;
  const ownRecords = [ownPlan, ownFollowup, ownAppointment];
  const hub = `/app/personal/care?tab=rounds&relationshipId=${uuid(1)}`;
  const entries = [
    "/app/personal", hub, `/app/personal/care?tab=followups&relationshipId=${uuid(1)}`, `/app/personal/health?relationshipId=${uuid(1)}`,
    "/app/personal/appointments?subject=me&tab=history&cursor=c", "/app/personal/services", `/app/family/members/${uuid(60)}`,
  ];
  const trailOf = (page: string): string[] => {
    const trail: string[] = [];
    for (let next = openerOf(page); next; next = openerOf(next)) trail.push(next);
    return trail;
  };

  it.each(entries)("remembers %s with its tab for every page with a rank", (from) => {
    for (const page of [care, ownProgram, ownRounds, ownAppointments, ...ownRecords, familyAppointment]) {
      recordOpener(from, page);
      expect(openerOf(page)).toBe(from);
    }
  });

  it("sets the opener from any lower rank of the same relationship", () => {
    for (const [from, to] of [
      [care, ownProgram], [care, ownRounds], [care, ownAppointments], [ownProgram, ownRounds],
      ...[care, ownProgram, ownRounds, ownAppointments].flatMap((page) => ownRecords.map((record) => [page, record] as const)),
    ] as const) {
      recordOpener(`${from}?page=2`, to);
      expect(openerOf(to)).toBe(`${from}?page=2`);
    }
  });

  it("does not mix two relationships, or a relationship and a family grant", () => {
    for (const to of [ownProgram, ownRounds, ...ownRecords]) {
      recordOpener(hub, to);
      recordOpener(otherCare, to);
      expect(openerOf(to)).toBeNull();
    }
    recordOpener(entries[4]!, familyAppointment);
    recordOpener(care, familyAppointment);
    expect(openerOf(familyAppointment)).toBeNull();
  });

  it("never makes a staff page the opener of a patient page, or the reverse, for the same relationship too", () => {
    for (const from of ["/app", services, "/app/appointments", patient, rounds, `${rounds}/1`]) {
      for (const to of [care, ownRounds, ...ownRecords, familyAppointment]) {
        recordOpener(hub, to);
        recordOpener(from, to);
        expect(openerOf(to)).toBeNull();
      }
    }
    for (const from of [...entries, care, ownRounds, ownPlan]) {
      for (const to of [patient, rounds, appointment]) {
        recordOpener(services, to);
        recordOpener(from, to);
        expect(openerOf(to)).toBeNull();
      }
    }
  });

  it("uses the fallback for a record opened from another record", () => {
    recordOpener(hub, ownFollowup);
    recordOpener(ownPlan, ownFollowup);
    expect(openerOf(ownFollowup)).toBeNull();
  });

  it("returns from a round to บริการ in one step", () => {
    recordOpener(hub, ownRounds);
    expect(trailOf(ownRounds)).toEqual([hub]);
  });

  it("still ends at บริการ after a step was recorded through its own page", () => {
    recordOpener(hub, ownRounds);
    recordOpener(ownRounds, step);
    recordOpener(`${step}?returnTo=x`, ownRounds);
    expect(openerOf(step)).toBeNull();
    expect(trailOf(ownRounds)).toEqual([hub]);
  });

  it("goes back from a Follow-up to the rounds, then to บริการ", () => {
    recordOpener(hub, ownRounds);
    recordOpener(ownRounds, ownFollowup);
    expect(trailOf(ownFollowup)).toEqual([ownRounds, hub]);
  });

  it("goes back from a Goal Plan to ข้อมูลสุขภาพ", () => {
    recordOpener(entries[3]!, ownPlan);
    expect(trailOf(ownPlan)).toEqual([entries[3]]);
  });

  it("stores nothing for the tabs, the step page and the menus of their own", () => {
    for (const to of ["/app/personal", "/app/personal/care", step, "/app/personal/measurements", "/app/personal/medications", "/app/personal/wellness"]) {
      recordOpener("/app/personal/health", to);
      expect(openerOf(to)).toBeNull();
      recordOpener(to === step ? "/app/personal/medications" : to, ownPlan);
    }
    recordOpener("/app/personal/medications", ownPlan);
    expect(openerOf(ownPlan)).toBeNull();
  });

  it("ends every chain at a rank-0 page of its own group or at a fallback, whatever was clicked", () => {
    const own = [...entries, care, otherCare, ownProgram, ownRounds, step, ownAppointments, ...ownRecords, familyAppointment, "/app/personal/medications"];
    const staff = [services, "/app", patient, rounds, program, `${rounds}/1`, ...records];
    const pages = [...own, ...staff];
    // A fixed pseudo-random walk (LCG), so a failure repeats. The high bits choose: the low ones have a short period.
    let seed = 11;
    let current = hub;
    let longest = 0;
    for (let count = 0; count < 5_000; count += 1) {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      const next = pages[Math.floor(seed / 65_536) % pages.length] ?? hub;
      recordOpener(current, next);
      current = next;
      const trail = trailOf(current);
      longest = Math.max(longest, trail.length);
      expect(new Set([current, ...trail]).size).toBe(trail.length + 1);
      expect(trail.every((page) => own.includes(page) === own.includes(current))).toBe(true);
    }
    expect(longest).toBeGreaterThan(1);
  });
});

describe("the store", () => {
  it("holds 50 pages and drops the oldest first", () => {
    for (let n = 1; n <= 51; n += 1) recordOpener(services, `/app/patients/${uuid(n)}`);
    expect(openerOf(`/app/patients/${uuid(1)}`)).toBeNull();
    expect(openerOf(`/app/patients/${uuid(2)}`)).toBe(services);
    expect(openerOf(`/app/patients/${uuid(51)}`)).toBe(services);
  });

  it("tells subscribers about changes only", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToOpeners(listener);
    recordOpener(services, patient);
    recordOpener(services, patient);
    expect(listener).toHaveBeenCalledTimes(1);
    clearOpeners();
    clearOpeners();
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    recordOpener(services, patient);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
