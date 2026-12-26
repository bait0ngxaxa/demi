import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  connection: vi.fn().mockResolvedValue(undefined),
  formProps: vi.fn(),
}));

vi.mock("next/server", () => ({ connection: mocks.connection }));
vi.mock("@/modules/legal/transport/legal-page-context", async () => ({
  getAccountCreationLegalView: async () => (await import("../../../tests/support/legal-fixtures")).accountCreationLegalViewFixture(),
}));
vi.mock("./onboarding-form", () => ({
  HospitalOnboardingForm: (props: Record<string, unknown>) => {
    mocks.formProps(props);
    return null;
  },
}));

import HospitalOnboardingPage from "./page";

describe("Hospital onboarding page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("ships no Hospital registry with the page: the applicant searches on the server", async () => {
    renderToStaticMarkup(await HospitalOnboardingPage());

    expect(mocks.formProps).toHaveBeenCalledTimes(1);
    expect(Object.keys(mocks.formProps.mock.calls[0]?.[0] ?? {})).toEqual(["legal"]);
  });
});
