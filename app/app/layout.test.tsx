import React from "react";
import type { ReactElement, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LINE_QUICK_ACTION_RETURN_TO_HEADER } from "@/modules/line/domain/line-navigation-intents";
import { UnauthenticatedError } from "@/shared/errors/application-error";

const mocks = vi.hoisted(() => ({
  getProtectedApplicationActor: vi.fn(),
  headers: vi.fn(),
  connection: vi.fn(),
  redirect: vi.fn((destination: string): never => {
    throw new Error(`NEXT_REDIRECT:${destination}`);
  }),
}));

vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("next/server", () => ({ connection: mocks.connection }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/modules/auth/services/application-access-service", () => ({
  getProtectedApplicationActor: mocks.getProtectedApplicationActor,
}));

import { WorkspaceLiffHistory } from "../workspace-liff-history";
import ProtectedApplicationLayout from "./layout";

async function renderProtectedShell(): Promise<React.JSX.Element> {
  const layoutElement = ProtectedApplicationLayout({ children: React.createElement("main") }) as ReactElement<{
    children: ReactNode;
  }>;
  // The protected tree only records history; initialization belongs to the document gate.
  const suspense = React.Children.toArray(layoutElement.props.children)
    .find((child): child is ReactElement<{ children: ReactNode }> => React.isValidElement(child) && child.type === React.Suspense);
  if (!suspense) throw new Error("Expected the protected Suspense boundary");
  const protectedShell = React.Children.toArray(suspense.props.children)
    .find((child): child is ReactElement<{ children: ReactNode }> => React.isValidElement(child) &&
      typeof child.type === "function" && child.type !== WorkspaceLiffHistory);
  if (!protectedShell) {
    throw new Error("Expected the protected application shell component");
  }

  const renderShell = protectedShell.type as unknown as (props: { children: ReactNode }) => Promise<React.JSX.Element>;
  return renderShell(protectedShell.props);
}

describe("Workspace LIFF history boundary", () => {
  it("renders history bookkeeping without resolving the actor or starting SDK initialization", () => {
    const layoutElement = ProtectedApplicationLayout({ children: React.createElement("main") }) as ReactElement<{ children: ReactNode }>;
    const children = React.Children.toArray(layoutElement.props.children) as ReactElement[];
    const suspenseIndex = children.findIndex((child) => child.type === React.Suspense);
    expect(suspenseIndex).toBeGreaterThanOrEqual(0);
    expect(React.Children.toArray((children[suspenseIndex] as ReactElement<{ children: ReactNode }>).props.children)
      .some((child) => React.isValidElement(child) && child.type === WorkspaceLiffHistory)).toBe(true);
    // It needs no actor: nothing about the DEMI session is resolved to render it.
    expect(mocks.getProtectedApplicationActor).not.toHaveBeenCalled();
  });
});

describe("protected application login redirect", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connection.mockResolvedValue(undefined);
    mocks.headers.mockResolvedValue(new Headers({
      [LINE_QUICK_ACTION_RETURN_TO_HEADER]: "/app/patients/assigned?task=screening",
    }));
    mocks.getProtectedApplicationActor.mockRejectedValue(new UnauthenticatedError());
  });

  it("preserves the exact screened-patient task through the parent layout guard", async () => {
    await expect(renderProtectedShell()).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnTo=%2Fapp%2Fpatients%2Fassigned%3Ftask%3Dscreening",
    );
  });

  it("ignores an unapproved request header and keeps the plain login boundary", async () => {
    mocks.headers.mockResolvedValue(new Headers({
      [LINE_QUICK_ACTION_RETURN_TO_HEADER]: "https://attacker.example/",
    }));

    await expect(renderProtectedShell()).rejects.toThrow("NEXT_REDIRECT:/login");
  });

  // Every page under app/app has this layout above it, so one gate covers them all: no request header opens it.
  it.each([
    ["x-demi-public-caregiver-invitation", "1"],
    ["next-url", "/app/family/invitations"],
    ["x-invoke-path", "/app/family/invitations"],
  ])("never renders its children without an actor, whatever %s says", async (name, value) => {
    mocks.headers.mockResolvedValue(new Headers({ [name]: value }));

    await expect(renderProtectedShell()).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(mocks.getProtectedApplicationActor).toHaveBeenCalledOnce();
  });
});
