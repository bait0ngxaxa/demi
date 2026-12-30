import { beforeEach, describe, expect, it, vi } from "vitest";

import { clearOpeners, openerOf, recordOpener, subscribeToOpeners } from "./page-opener";

const uuid = (n: number): string => `${String(n).padStart(8, "0")}-1111-4111-8111-111111111111`;
const patient = `/app/patients/${uuid(1)}`;
const otherPatient = `/app/patients/${uuid(2)}`;
const program = `${patient}/programs/${uuid(10)}`;
const rounds = `${program}/rounds`;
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
    for (const from of ["/app", "/app/appointments", otherPatient, `${otherPatient}/programs/${uuid(20)}/rounds`, `${otherPatient}/appointments`]) {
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
    for (const to of [`${patient}/appointments`, `${program}/report`, "/app/patients/provision", "/app/appointments"]) {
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
