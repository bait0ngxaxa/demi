import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ForbiddenError, UnauthenticatedError } from "@/shared/errors/application-error";
const mock = vi.hoisted(() => ({ actor: vi.fn(), list: vi.fn(), exercises: vi.fn(), weightGoal: vi.fn(), connection: vi.fn(), redirect: vi.fn((path: string) => { throw new Error(`redirect:${path}`); }) }));
vi.mock("next/server", () => ({ connection: mock.connection }));
vi.mock("next/navigation", () => ({ usePathname: () => null, useRouter: () => ({ refresh: vi.fn() }), redirect: mock.redirect }));
vi.mock("@/modules/auth/services/application-access-service", () => ({ getProtectedApplicationActor: mock.actor }));
vi.mock("@/modules/meals/services/personal-meal-query-service", () => ({ listOwnPersonalMeals: mock.list }));
vi.mock("@/modules/exercises/services/personal-exercise-query-service", () => ({ listOwnPersonalExercises: mock.exercises }));
vi.mock("@/modules/weight-goals/services/personal-weight-goal-query-service", () => ({ getOwnPersonalWeightGoal: mock.weightGoal }));
vi.mock("./personal-wellness-workspace", () => ({ PersonalWellnessWorkspace: () => <p>ข้อมูลที่คุณบันทึก</p> }));
import Page from "./page";
import { weightGoalBangkokToday } from "@/modules/weight-goals/domain/personal-weight-goal";
describe("private Wellness page", () => {
  beforeEach(() => { vi.clearAllMocks(); mock.actor.mockResolvedValue({ userId: "own", personId: "person" }); mock.list.mockResolvedValue({ items: [], nextCursor: null }); mock.exercises.mockResolvedValue({ items: [], nextCursor: null }); mock.weightGoal.mockResolvedValue(null); });
  it("uses request-time rendering then independently resolves all three authenticated SELF domains", async () => {
    expect(renderToStaticMarkup(await Page())).toContain("ข้อมูลที่คุณบันทึก"); expect(mock.connection).toHaveBeenCalledOnce(); expect(mock.exercises).toHaveBeenCalledWith({ userId: "own", personId: "person" }, { occurredOn: weightGoalBangkokToday(new Date()) }); expect(mock.list).toHaveBeenCalledWith({ userId: "own", personId: "person" }, { occurredOn: weightGoalBangkokToday(new Date()) }); expect(mock.weightGoal).toHaveBeenCalledWith({ userId: "own", personId: "person" });
  });
  it("uses opaque actor remount key and independent fresh create nonces", async () => {
    const first = await Page(); mock.actor.mockResolvedValue({ userId: "second", personId: "other" }); const second = await Page();
    expect(first.key).not.toBe(second.key); expect(first.key).toMatch(/^[a-f0-9]{64}$/u);
    expect(first.props.children.props.mealNonce).not.toBe(first.props.children.props.exerciseNonce); expect(first.props.children.props.weightGoalNonce).not.toBe(first.props.children.props.mealNonce); expect(first.props.children.props.weightGoalNonce).not.toBe(first.props.children.props.exerciseNonce);
    expect(second.props.children.props.mealNonce).not.toBe(first.props.children.props.mealNonce);
    expect(JSON.stringify(first.props)).not.toMatch(/userId|personId|patientProfileId/u);
  });
  it.each(["list", "exercises", "weightGoal"] as const)("renders neither private section when %s denies, explaining instead of redirecting", async (service) => {
    mock[service].mockRejectedValue(new ForbiddenError());
    const html = renderToStaticMarkup(await Page());
    expect(html).toContain("บัญชีนี้ยังเปิดข้อมูลผู้ป่วยไม่ได้"); expect(html).toContain(">สุขภาพ</h1>"); expect(html).not.toContain("ข้อมูลที่คุณบันทึก");
    expect(mock.redirect).not.toHaveBeenCalled();
  });
  it.each([{ error: new UnauthenticatedError(), path: "/login" }, { error: new ForbiddenError(), path: "/app" }])("denies safely via $path", async ({ error, path }) => {
    mock.actor.mockRejectedValue(error); await expect(Page()).rejects.toThrow(`redirect:${path}`); expect(mock.list).not.toHaveBeenCalled(); expect(mock.exercises).not.toHaveBeenCalled();
  });
});
