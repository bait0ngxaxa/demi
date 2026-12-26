// @vitest-environment jsdom

import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { listRepoSourceFiles, readRepoSource } from "../../../tests/support/repo-source-index";
import { PublicFormSkeleton } from "@/components/ui/loading-skeletons";

import { PublicFormShell, PublicFormStatus, PublicFormTitle, type PublicFormShellProps } from "./public-form-shell";

const steps = [{ label: "ตรวจสอบข้อมูล" }, { label: "ตั้งรหัสผ่าน", note: "ด้วยตนเอง" }, { label: "เข้าสู่ระบบ" }];

function render(element: React.JSX.Element): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(element);
  return root;
}

function shell(props: Partial<PublicFormShellProps> = {}): HTMLElement {
  return render(
    <PublicFormShell artwork="account-linking" title="ลงทะเบียนครั้งแรก" {...props}>
      <PublicFormTitle>ตั้งรหัสผ่าน</PublicFormTitle>
    </PublicFormShell>,
  );
}

const counter = (root: HTMLElement): string | undefined => /ขั้นตอนที่ \d+ จาก \d+/u.exec(root.textContent ?? "")?.[0];

describe("PublicFormShell", () => {
  it("has one main and one h1, and the h1 belongs to the form, not to the panel title", () => {
    for (const root of [shell(), shell({ steps, currentStep: 2 }), shell({ mobileHeader: "brand", subtitle: "คำอธิบาย" })]) {
      expect(root.querySelectorAll("main")).toHaveLength(1);
      expect([...root.querySelectorAll("h1")].map(({ textContent }) => textContent)).toEqual(["ตั้งรหัสผ่าน"]);
      expect(root.querySelectorAll("h2, h3")).toHaveLength(0);
    }
  });

  it("marks the current step and names the finished ones for screen readers", () => {
    const items = [...shell({ steps, currentStep: 2 }).querySelectorAll("ol > li")];
    expect(items.map((item) => item.getAttribute("aria-current"))).toEqual([null, "step", null]);
    expect(items.map((item) => item.textContent?.includes("เสร็จแล้ว"))).toEqual([true, false, false]);
    expect(items[0]?.querySelector(".sr-only")?.textContent?.trim()).toBe("เสร็จแล้ว");
    expect(items[1]?.textContent).toContain("ด้วยตนเอง");
  });

  it.each([1, 2, 3])("counts the same steps in the list and in the mobile counter (step %i)", (currentStep) => {
    const root = shell({ steps, currentStep });
    const items = [...root.querySelectorAll("ol > li")];
    expect(counter(root)).toBe(`ขั้นตอนที่ ${currentStep} จาก ${items.length}`);
    expect(items.findIndex((item) => item.getAttribute("aria-current") === "step") + 1).toBe(currentStep);
  });

  it("shows no step anywhere when none are given or the current one is unknown", () => {
    for (const root of [shell(), shell({ steps: [], currentStep: 1 }), shell({ steps })]) {
      expect(root.querySelector("ol")).toBeNull();
      expect(counter(root)).toBeUndefined();
    }
  });

  it("can leave out only the mobile counter", () => {
    const root = shell({ steps, currentStep: 1, showMobileProgress: false });
    expect(root.querySelectorAll("ol > li")).toHaveLength(3);
    expect(counter(root)).toBeUndefined();
  });

  it("keeps the artwork decorative and the legal documents reachable", () => {
    const root = shell();
    expect([...root.querySelectorAll("img")].every((image) => image.alt === "" && image.closest('[aria-hidden="true"]'))).toBe(true);
    expect(root.querySelector('a[href="/legal/terms"]')).not.toBeNull();
  });
});

describe("layout contract — DESIGN.md PublicFormShell", () => {
  it("shows the panel only from lg and the mobile header and its counter only below lg", () => {
    const root = shell({ steps, currentStep: 2 });
    const panel = root.querySelector("ol")?.closest(".hidden");
    expect(panel?.classList.contains("lg:block")).toBe(true);
    const mobileCounter = [...root.querySelectorAll("p")].find(({ textContent }) => textContent?.startsWith("ขั้นตอนที่"));
    expect(mobileCounter?.closest('[class~="lg:hidden"]')).not.toBeNull();
    expect(panel?.contains(mobileCounter ?? null)).toBe(false);
  });

  it.each(["compact", "wide"] as const)("gives the %s skeleton the columns of the page it stands for", (variant) => {
    const columns = (root: HTMLElement): string | undefined => [...(root.querySelector("main")?.classList ?? [])].find((name) => name.startsWith("lg:grid-cols-"));
    const skeleton = render(<PublicFormSkeleton label="กำลังโหลด..." variant={variant} />);
    expect(columns(skeleton)).toBeDefined();
    expect(columns(skeleton)).toBe(columns(shell({ width: variant === "wide" ? "wide" : "default" })));
    expect(skeleton.querySelector("img, h1")).toBeNull();
    expect(skeleton.querySelector('[role="status"]')?.textContent).toBe("กำลังโหลด...");
  });
});

describe("layout contract — no dark panel on public forms (2026-11-29, 2026-12-26)", () => {
  it.each(["app/login", "app/register", "app/activate", "app/hospital/onboarding", "app/recover", "app/(invitation)", "app/line/account/recover", "src/components/public-form", "src/components/activation"])("%s", (directory) => {
    const files = listRepoSourceFiles(directory).filter(({ name }) => !/\.test\./u.test(name)).map((entry) => join(entry.parentPath, entry.name));
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((file) => readRepoSource(file).includes("bg-brand-deep"))).toEqual([]);
  });

  it("PublicFormSkeleton", () => {
    expect(renderToStaticMarkup(<PublicFormSkeleton label="กำลังโหลด..." variant="wide" />)).not.toContain("bg-brand-deep");
  });
});

describe("PublicFormStatus", () => {
  it("is named by its h1, and takes focus instead of announcing itself when the caller moves focus", () => {
    const focused = render(<PublicFormStatus idPrefix="done" role="status" statusRef={() => undefined} title="ลงทะเบียนแล้ว" tone="success"><p>รายละเอียด</p></PublicFormStatus>);
    const region = focused.querySelector('[role="status"]');
    expect(region?.getAttribute("aria-live")).toBe("off");
    expect(region?.getAttribute("tabindex")).toBe("-1");
    expect(focused.querySelector(`#${region?.getAttribute("aria-labelledby")}`)?.tagName).toBe("H1");

    const titleOnly = render(<PublicFormStatus idPrefix="done" title="ปฏิเสธคำเชิญแล้ว" tone="success" />);
    expect(titleOnly.querySelector("[aria-describedby]")).toBeNull();
    expect(titleOnly.querySelector("#done-description")).toBeNull();

    const announced = render(<PublicFormStatus idPrefix="done" role="alert" title="ยังยืนยันผลไม่ได้" tone="warning"><p>รายละเอียด</p></PublicFormStatus>);
    expect(announced.querySelector('[role="alert"]')?.hasAttribute("aria-live")).toBe(false);
    expect(announced.querySelector('[role="alert"]')?.hasAttribute("tabindex")).toBe(false);
  });
});
