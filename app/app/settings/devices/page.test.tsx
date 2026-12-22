import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ForbiddenError, InfrastructureError, UnauthenticatedError } from "@/shared/errors/application-error";

const mocks = vi.hoisted(() => ({ actor: vi.fn(), list: vi.fn(), redirect: vi.fn() }));
vi.mock("next/server", () => ({ connection: () => Promise.resolve() }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/modules/auth/services/request-application-actor", () => ({ getRequestApplicationActor: mocks.actor }));
vi.mock("@/modules/auth/services/account-session-management-service", () => ({ listMyAccountSessions: mocks.list }));
vi.mock("./account-device-manager", () => ({ AccountDeviceManager: () => null }));

import { PageHeader } from "@/components/ui/page-header";

import { AccountDeviceManager } from "./account-device-manager";
import AccountDevicesPage, { metadata } from "./page";

const actor = { userId: "u" };
const page = { sessions: [], nextCursor: null };

function children(element: ReactElement): ReactElement<Record<string, unknown>>[] {
  const nodes = (element.props as { children: ReactNode }).children;
  return (Array.isArray(nodes) ? nodes : [nodes]).filter((node) => isValidElement<Record<string, unknown>>(node));
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue(actor);
  mocks.list.mockResolvedValue(page);
  mocks.redirect.mockImplementation((path: string) => { throw new Error(`redirect:${path}`); });
});

describe("account devices page", () => {
  it("lists the signed-in account once, by the verified actor only, and links back to settings", async () => {
    const parts = children(await AccountDevicesPage());

    expect(mocks.list.mock.calls).toEqual([[actor]]);
    expect(parts.find(({ type }) => type === AccountDeviceManager)?.props.initialPage).toBe(page);
    expect(parts.find(({ type }) => type === PageHeader)?.props).toMatchObject({
      title: "อุปกรณ์ที่เข้าสู่ระบบ",
      breadcrumbs: [{ label: "พื้นที่ส่วนตัว", href: "/app/personal" }, { label: "ตั้งค่า", href: "/app/settings" }, { label: "อุปกรณ์ที่เข้าสู่ระบบ" }],
    });
    expect(parts.at(-1)?.props).toMatchObject({ href: "/app/settings", children: "กลับไปตั้งค่า" });
    expect(metadata.title).toBe("อุปกรณ์ที่เข้าสู่ระบบ");
  });

  it("passes a temporary failure on as an unavailable list, not an empty one", async () => {
    mocks.list.mockRejectedValue(new InfrastructureError("database detail"));
    const parts = children(await AccountDevicesPage());

    expect(parts.find(({ type }) => type === AccountDeviceManager)?.props.initialPage).toBeNull();
  });

  it.each([
    [new UnauthenticatedError(), "redirect:/login"],
    [new ForbiddenError(), "redirect:/app"],
  ])("follows the settings access rules for %s", async (error, expected) => {
    mocks.actor.mockRejectedValue(error);
    await expect(AccountDevicesPage()).rejects.toThrow(expected);
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("leaves an unexpected error to the error boundary", async () => {
    mocks.list.mockRejectedValue(new TypeError("defect"));
    await expect(AccountDevicesPage()).rejects.toThrow("defect");
  });
});
