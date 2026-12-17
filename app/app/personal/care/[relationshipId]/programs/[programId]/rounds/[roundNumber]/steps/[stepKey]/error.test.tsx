import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ params: {} as Record<string, string> }));

vi.mock("next/navigation", () => ({ useParams: () => navigation.params }));
vi.mock("@/components/ui/mobile-top-bar", () => ({
  MobileTopBar: ({ breadcrumbHref, title }: { breadcrumbHref: string; title: ReactNode }) => <a href={breadcrumbHref}>{title}</a>,
}));

import PatientRoundStepError from "./error";

const relationshipId = "11111111-1111-4111-8111-111111111111";

function hrefs(): string[] {
  const markup = renderToStaticMarkup(<PatientRoundStepError error={new Error("failed")} retry={vi.fn()} />);
  return [...markup.matchAll(/href="([^"]*)"/gu)].map(([, href = ""]) => href.replaceAll("&amp;", "&"));
}

describe("patient recording error page", () => {
  beforeEach(() => { navigation.params = {}; });

  it("returns to the services hub of the Hospital the patient was recording for", () => {
    navigation.params = { relationshipId };
    const hub = `/app/personal/care?tab=rounds&relationshipId=${relationshipId}`;
    expect(hrefs()).toEqual([hub, hub]);
  });

  it("falls back to the hub when the route has no relationship", () => {
    expect(hrefs()).toEqual(["/app/personal/care", "/app/personal/care"]);
  });
});
