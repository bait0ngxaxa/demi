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
