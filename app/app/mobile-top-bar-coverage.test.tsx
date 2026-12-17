// @vitest-environment jsdom

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { HospitalStatus, MembershipStatus, MembershipType, Profession, Role } from "@prisma/client";
import { act, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { AppShell } from "@/components/app-shell/app-shell";
import { projectApplicationNavigation } from "@/components/app-shell/application-navigation";
import type { ActorContext } from "@/modules/auth/types/actor-context";

/*
 * ADR-0036: below lg, stack and flow screens have no DEMI header, so every screen that can replace a page (error
 * boundaries, loading states) must bring the mobile top bar or its skeleton, or the person loses Up/Close.
 */

const navigation = vi.hoisted(() => ({ pathname: "/app", push: vi.fn(), back: vi.fn() }));

vi.mock("next/navigation", () => ({
  useParams: () => ({}),
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: navigation.push, back: navigation.back, refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock("@/components/app-shell/logout-button", () => ({ LogoutButton: () => <button type="button">ออกจากระบบ</button> }));

const BAR_TITLE = "ยังไม่สามารถแสดงหน้านี้ได้";
const hospitalId = "11111111-1111-4111-8111-111111111111";
const owner: ActorContext = {
  userId: "22222222-2222-4222-8222-222222222222",
  personId: "33333333-3333-4333-8333-333333333333",
  roles: [Role.HOSPITAL],
  hospitalMemberships: [{ hospitalId, membershipType: MembershipType.OWNER, profession: Profession.NURSE, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE }],
  osmHospitalRelationships: [],
};
const workNavigation = projectApplicationNavigation(owner, []);

type BoundaryProps = { error: Error & { digest?: string }; retry: () => void };

function filesNamed(name: string): string[] {
  return readdirSync(join(process.cwd(), "app", "app"), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name === name)
    .map((entry) => relative(process.cwd(), join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
    .sort();
}

async function boundary(path: string): Promise<ComponentType<BoundaryProps>> {
  const loaded = (await import(/* @vite-ignore */ `../../${path}`)) as { default: ComponentType<BoundaryProps> };
  return loaded.default;
}

function renderIn(pathname: string, Boundary: ComponentType<BoundaryProps>): HTMLElement {
  navigation.pathname = pathname;
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(
    <AppShell displayName="ผู้ดูแล" navigation={workNavigation} roleLabels={[]}>
      <Boundary error={new Error("synthetic")} retry={vi.fn()} />
    </AppShell>,
  );
  return root;
}

const upLink = (root: ParentNode): HTMLAnchorElement | null => root.querySelector("[data-mobile-top-bar] a[data-up-navigation]");

describe("error boundaries bring the mobile top bar", () => {
  const boundaries = filesNamed("error.tsx");

  it("finds the error boundaries", () => {
    expect(boundaries.length).toBeGreaterThan(10);
  });

  it.each(boundaries)("%s renders the bar on a stack screen", async (path) => {
    const root = renderIn("/app/patients/rel-1", await boundary(path));
    expect(root.querySelector("[data-mobile-top-bar]")?.textContent).toContain(BAR_TITLE);
  });

  it("offers ย้อนกลับ to the screen's tab under a stack path", async () => {
    const root = renderIn("/app/patients/rel-1", await boundary("app/app/error.tsx"));
    expect(upLink(root)?.getAttribute("aria-label")).toBe("ย้อนกลับ");
    expect(upLink(root)?.getAttribute("href")).toBe("/app/patients");
    // The in-content recovery links stay.
    expect(root.querySelector("main")?.textContent).toContain("ลองโหลดอีกครั้ง");
    expect(root.querySelector('main a[href="/app"]')).not.toBeNull();
  });

  it("offers ปิด under a flow path, with no bottom tabs", async () => {
    const root = renderIn("/app/appointments/new", await boundary("app/app/appointments/new/error.tsx"));
    expect(upLink(root)?.getAttribute("aria-label")).toBe("ปิด");
    expect(upLink(root)?.getAttribute("href")).toBe("/app/appointments");
    expect(root.querySelector('nav[aria-label="เมนูหลักบนมือถือ"]')).toBeNull();
  });

  it("renders no bar on a root screen, where the DEMI header stays", async () => {
    const root = renderIn("/app", await boundary("app/app/error.tsx"));
    expect(root.querySelector("[data-mobile-top-bar]")).toBeNull();
    expect(root.querySelector("header.app-shell-header")?.textContent).toContain("DEMI");
  });

  describe("bar title without a page heading", () => {
    beforeAll(() => Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true));
    afterAll(() => Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT"));

    it("shows the title at once on a stack screen when nothing below it can scroll under the bar", async () => {
      const Boundary = await boundary("app/app/workforce/error.tsx");
      navigation.pathname = "/app/patients/rel-1";
      const container = document.createElement("div");
      document.body.append(container);
      const root = createRoot(container);
      await act(async () => {
        root.render(
          <AppShell displayName="ผู้ดูแล" navigation={workNavigation} roleLabels={[]}>
            <Boundary error={new Error("synthetic")} retry={vi.fn()} />
          </AppShell>,
        );
        await new Promise((done) => setTimeout(done, 50));
      });
      const title = container.querySelector("[data-mobile-top-bar] p");
      expect(title?.textContent).toBe(BAR_TITLE);
      expect(title?.hasAttribute("aria-hidden")).toBe(false);
      act(() => root.unmount());
      container.remove();
    });
  });
});

describe("loading states bring the mobile top bar", () => {
  const COMPONENTS_DIRECTORY = join(process.cwd(), "src", "components");
  const BAR_COMPONENTS = new Set(["PageHeaderSkeleton", "MobileTopBarSkeleton", "PageHeader"]);
  /** Root screens keep the DEMI header, so their hero skeleton is enough. */
  const ROOT_LOADING_FILES: Readonly<Record<string, string>> = {
    "app/app/loading.tsx": "HomeHeroSkeleton",
    "app/app/personal/loading.tsx": "HomeHeroSkeleton",
  };

  /** Shared skeleton components that render one of the bar components, directly or through another one. */
  const barSkeletons = (() => {
    const exported = readdirSync(COMPONENTS_DIRECTORY, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".tsx") && !/\.(?:test|spec)\./u.test(entry.name))
      .flatMap((entry) => {
        const source = readFileSync(join(entry.parentPath, entry.name), "utf8").replaceAll("\r\n", "\n");
        return [...source.matchAll(/export function (\w+Skeleton)\([\s\S]*?\n\}\n/gu)].map((match) => ({ name: match[1] ?? "", body: match[0] }));
      });
    const names = new Set(BAR_COMPONENTS);
    let grew = true;
    while (grew) {
      grew = false;
      for (const { name, body } of exported) {
        if (!names.has(name) && [...names].some((bar) => body.includes(`<${bar}`))) {
          names.add(name);
          grew = true;
        }
      }
    }
    return names;
  })();

  it("knows the shared page skeletons that include the bar", () => {
    for (const name of ["DirectorySkeleton", "DetailSkeleton", "FormSkeleton", "MoreNavigationSkeleton"]) expect(barSkeletons).toContain(name);
    expect(barSkeletons).not.toContain("HomeHeroSkeleton");
  });

  it.each(filesNamed("loading.tsx"))("%s renders a page header skeleton, the bar skeleton or a skeleton that includes one", (path) => {
    const source = readFileSync(join(process.cwd(), path), "utf8");
    const rootSkeleton = ROOT_LOADING_FILES[path];
    const covered = [...barSkeletons].some((name) => source.includes(`<${name}`))
      || (rootSkeleton !== undefined && source.includes(`<${rootSkeleton}`));
    expect(covered).toBe(true);
  });
});

describe("layout contract — DESIGN.md Responsive Layout / Mobile (ADR-0036 main padding)", () => {
  const css = readFileSync(join(process.cwd(), "app", "globals.css"), "utf8");

  it("drops main's top padding below lg only when the page renders the bar, and keeps it plus the status bar otherwise", () => {
    const mobile = css.slice(css.indexOf("@media not all and (min-width: 64rem) {"));
    expect(mobile).toMatch(/\.app-shell-main-content:has\(\.app-mobile-top-bar\) \{\s*padding-top: 0;/u);
    expect(mobile).toMatch(
      /:is\(\[data-mobile-screen="stack"\], \[data-mobile-screen="flow"\]\) \.app-shell-main-content:not\(:has\(\.app-mobile-top-bar\)\) \{\s*padding-top: calc\(2rem \+ env\(safe-area-inset-top, 0px\)\);/u,
    );
    expect(mobile).toMatch(/\.app-shell-notices:not\(:empty\) \{\s*padding-top: calc\(2rem \+ env\(safe-area-inset-top, 0px\)\);/u);
  });

  it("leaves desktop main padding to the shell utilities", () => {
    const desktop = css.slice(css.indexOf("@media (min-width: 64rem) {"));
    expect(desktop.slice(0, desktop.indexOf("\n}\n"))).not.toContain("data-mobile-screen");
  });
});
