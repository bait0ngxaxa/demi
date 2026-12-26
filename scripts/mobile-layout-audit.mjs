// Mobile layout audit (docs/engineering/MOBILE_LAYOUT_AUDIT.md): real Next routes, protected layout, Supabase SSR
// cookies, the real /login server action, PostgreSQL and Chromium. Only the Supabase Auth responses are synthetic.
// For each route x viewport it saves a full-page screenshot for human before/after review and, on phone viewports,
// fails on horizontal overflow that scripts/mobile-layout-known-overflow.json does not list (or lists but no longer
// sees) or on absolute descendants that escape a horizontal scroller. Screenshots are not compared pixel by pixel.
// Requires the disposable DB (test:db:up + prisma:migrate:test) and Playwright installed outside the repo.
// The fixture resets the disposable DB exactly like the integration global setup.
// --header (Phase VI.7, scripts/header-visual-audit-profile.mjs) measures workspace and module headers instead and
// accepts --output <dir>, --baseline <git-ref> (render that commit's app/ and src/ in the copy, for before captures)
// and --compare <before-dir> (before | after sheets); its directories stay inside .artifacts/ (artifact-output-path.mjs).
// --devices (scripts/account-devices-audit-profile.mjs) exercises account device management at eight widths.
// --navigation (Phase VI.8, scripts/navigation-visual-audit-profile.mjs) measures the desktop sidebar and the mobile
// bottom navigation with the same --output, --baseline and --compare options and the same directory safeguards.
import assert from "node:assert/strict";
import { lockDisposableDatabase } from "./integration-lock.mjs";
import { spawn, spawnSync } from "node:child_process";
import { generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { availableParallelism, freemem, tmpdir } from "node:os";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

import { assertSeparateDirectories, captureAuditScreenshot, prepareOutputDirectory, resolveArtifactDirectory, writeEvidenceFile, writeOutputManifest } from "./artifact-output-path.mjs";
import { assertDeclaredHeader, validateCurrentHeaderAudit } from "./compare-header-visual-audits.mjs";
import { validateCurrentHomeAudit } from "./compare-home-visual-audits.mjs";
import { assertDeclaredNavigationArtwork, assertNavigationPending, validateCurrentNavigationAudit } from "./compare-navigation-visual-audits.mjs";
import { composeEvidenceComparisons } from "./compose-evidence-comparisons.mjs";
import { stopNext } from "./stop-next.mjs";
import { runCleanupSteps, settleRun } from "./evidence-cleanup.mjs";
import { assertDisposableIntegrationDatabase, assertDisposableIntegrationEnvironment, readCommittedIntegrationEnvironment } from "./integration-environment.mjs";
import { HEADER_AUDIT_COLLAPSED_WIDTHS, HEADER_AUDIT_VIEWPORTS, NETWORK_REPORTING_ROUTE, expectedHeaderAuditCases, headerAuditRoutes } from "./header-visual-audit-profile.mjs";
import {
  NAVIGATION_AUDIT_COLLAPSED_WIDTHS, NAVIGATION_REDUCED_MOTION_WIDTH, navigationAuditRoutes, navigationPendingExpectation, navigationAuditViewports,
} from "./navigation-visual-audit-profile.mjs";
import { HOME_AUDIT_ROUTES, HOME_AUDIT_VIEWPORTS, expectedHomeAuditCases } from "./home-visual-audit-profile.mjs";
import { measureContainment } from "./mobile-layout-containment.mjs";
import { DEVICES_ROUTE, DEVICES_ROUTES, DEVICES_VIEWPORTS, exerciseAccountDevices, exerciseStaleDeviceConfirmation } from "./account-devices-audit-profile.mjs";
import {
  CREDENTIAL_HANDOFF_ROUTE, CREDENTIAL_HANDOFF_VIEWPORTS, NEW_ACCOUNT_ROUTE, NEW_ACCOUNT_SCREENSHOT, exerciseCredentialHandoffBack, openNewAccountInvitation,
} from "./credential-handoff-audit-profile.mjs";
import { assertSearchDirectoryLayout, exerciseNetworkDirectoryScope, exercisePatientDirectorySearch, SEARCH_DIRECTORY_ROUTES, SEARCH_DIRECTORY_VIEWPORTS } from "./search-directory-audit-profile.mjs";
import { EXPECTED_REDIRECTS, PLACEHOLDERS, ROLES, ROUTES as ROUTE_LIST } from "./mobile-layout-routes.mjs";

const root = resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);
const production = process.argv.includes("--production");
const reportOnly = process.argv.includes("--report-only");
const homeOnly = process.argv.includes("--home");
// Phase VI.6: open each Home through the Workspace LIFF entry with the mocked SDK (tests/fixtures/workspace-liff-sdk.mjs,
// aliased only in the disposable copy) instead of a direct document request. Compare with an ordinary --home run.
const workspaceLiff = process.argv.includes("--liff");
const stepTimeout = workspaceLiff ? 45_000 : 120_000;
const headerProfile = process.argv.includes("--header");
const navigationProfile = process.argv.includes("--navigation");
const searchProfile = process.argv.includes("--search");
const devicesProfile = process.argv.includes("--devices");
const desktopOnly = process.argv.includes("--desktop");
assert([homeOnly, headerProfile, navigationProfile, searchProfile, devicesProfile].filter(Boolean).length <= 1, "Home, header, navigation, search and devices are separate profiles");
assert(!workspaceLiff || homeOnly || headerProfile || navigationProfile, "--liff is only supported with --home, --header or --navigation");
assert(!desktopOnly || homeOnly || headerProfile, "--desktop is a focused recheck for --home or --header");
/** Header and navigation evidence: --output, --baseline and --compare, a manifest, and screenshots of the first viewport. */
const evidenceProfile = headerProfile || navigationProfile || searchProfile || devicesProfile;
/** Home, header and navigation profiles sign in only their own roles and seed the multi-role Home accounts. */
const profileMode = homeOnly || evidenceProfile;
const progress = (message) => { if (profileMode) console.log(`[audit] ${message}`); };
const WORKSPACE_LIFF_ID = "1000000001-Workspace";
const allowlistPath = resolve(root, "scripts/mobile-layout-known-overflow.json");
const argument = (name) => {
  const index = process.argv.indexOf(name);
  return index === -1 ? null : process.argv[index + 1] ?? null;
};
const baseline = evidenceProfile ? argument("--baseline") : null;
assert(baseline === null || /^[\w./-]+$/u.test(baseline), "--baseline must be a plain git ref or commit");
const defaultEvidenceDirectory = searchProfile ? ".artifacts/search-directory"
  : devicesProfile ? ".artifacts/account-devices"
  : navigationProfile ? ".artifacts/navigation-visual-identity" : ".artifacts/workspace-header-visual-identity";
const profileSuffix = `${workspaceLiff ? "-liff" : ""}${desktopOnly ? "-desktop" : ""}`;
const defaultHomeDirectory = `.artifacts/home-visual-identity${profileSuffix}`;
// Keep the historical full Home default. Explicit or focused output follows the shared ownership rules.
const managedOutput = evidenceProfile || (homeOnly && (desktopOnly || process.argv.includes("--output")));
const artifacts = evidenceProfile
  ? resolveArtifactDirectory(root, argument("--output") ?? `${defaultEvidenceDirectory}${profileSuffix}`)
  : managedOutput ? resolveArtifactDirectory(root, process.argv.includes("--output") ? argument("--output") : defaultHomeDirectory)
    : resolve(root, homeOnly ? defaultHomeDirectory : ".artifacts/mobile-layout");
const compareWith = evidenceProfile && process.argv.includes("--compare") ? resolveArtifactDirectory(root, argument("--compare"), "--compare") : null;
if (compareWith) assertSeparateDirectories(artifacts, compareWith);
/** Header and navigation profile files written by this run, relative to `artifacts`; recorded as the manifest even on failure. */
const written = [];

const VIEWPORTS = [
  { name: "360x740", width: 360, height: 740, phone: true },
  { name: "390x844", width: 390, height: 844, phone: true },
  { name: "1280x800", width: 1280, height: 800, phone: false },
];
/** Route paths by role, in run order (scripts/mobile-layout-routes.mjs; --home: scripts/home-visual-audit-profile.mjs). */
const ROUTES = homeOnly ? HOME_AUDIT_ROUTES
  : headerProfile ? headerAuditRoutes({ liff: workspaceLiff })
  : navigationProfile ? navigationAuditRoutes({ liff: workspaceLiff })
  : searchProfile ? SEARCH_DIRECTORY_ROUTES
  : devicesProfile ? DEVICES_ROUTES
  : Object.fromEntries(ROLES.map((role) => [role, ROUTE_LIST.filter((route) => route.role === role).map(({ path }) => path)]));
const homeViewports = HOME_AUDIT_VIEWPORTS;
const isDesktopRecheckWidth = (width) => Number(width) === 1440;

/**
 * Runs in the page (header profile). Geometry of the content header, its artwork, the root AppHeader and the
 * MobileTopBar, and the facts the header assertions check. Boxes are CSS pixels rounded to 0.5.
 */
function measureHeaderPresentation() {
  const round = (value) => Math.round(value * 2) / 2;
  const box = (element) => {
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return { x: round(rect.x), y: round(rect.y + window.scrollY), width: round(rect.width), height: round(rect.height) };
  };
  const visible = (element) => Boolean(element) && element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
  const main = document.querySelector("#application-main-content");
  const headings = [...(main?.querySelectorAll("h1") ?? [])].filter(visible);
  const heading = headings[0] ?? null;
  const contentHeader = heading?.closest("section, header") ?? null;
  const appHeader = [...document.querySelectorAll("header.app-shell-header")].find(visible) ?? null;
  const topBar = [...document.querySelectorAll("[data-mobile-top-bar]")].find(visible) ?? null;
  const image = (element) => ({
    src: new URL(element.currentSrc || element.src).pathname, alt: element.getAttribute("alt"), hidden: element.getAttribute("aria-hidden"),
    loaded: element.complete && element.naturalWidth === 128 && element.naturalHeight === 128,
    focusable: element.tabIndex >= 0 || Boolean(element.closest("a, button")), box: box(element),
  });
  const artwork = [...(contentHeader?.querySelectorAll("img") ?? [])].filter(visible).map(image);
  const intersects = (a, b) => Boolean(a && b) && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  const headingBox = box(heading);
  // Thai marks may extend past the line box; they are clipped only where the heading or a container up to its header
  // stops overflow and the content no longer fits.
  const clips = (element) => ["hidden", "clip"].some((value) => [getComputedStyle(element).overflowX, getComputedStyle(element).overflowY].includes(value));
  let clipped = false;
  for (let element = heading; element && contentHeader?.contains(element); element = element.parentElement) {
    if (clips(element) && (element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1)) clipped = true;
  }
  const firstShortcut = [...(main?.querySelectorAll(["personal-shortcuts-heading", "work-home-menu-heading", "work-home-tools-heading"]
    .map((id) => `section:has(h2#${id}) a`).join(", ")) ?? [])].find(visible);
  return {
    screen: document.querySelector("[data-mobile-screen]")?.getAttribute("data-mobile-screen") ?? null,
    sidebar: document.documentElement.getAttribute("data-desktop-sidebar"),
    headingCount: headings.length,
    heading: heading ? { text: heading.textContent, box: headingBox, lineHeight: getComputedStyle(heading).lineHeight,
      clipped } : null,
    contentHeader: contentHeader ? { tag: contentHeader.tagName.toLowerCase(), box: box(contentHeader) } : null,
    artwork,
    artworkOverlapsHeading: artwork.some((item) => intersects(item.box, headingBox)),
    artworkOutsideHeader: artwork.some(({ box: item }) => {
      const outer = box(contentHeader);
      return !outer || item.x < outer.x || item.y < outer.y || item.x + item.width > outer.x + outer.width || item.y + item.height > outer.y + outer.height;
    }),
    appHeader: appHeader ? { box: box(appHeader), text: appHeader.textContent, artwork: [...appHeader.querySelectorAll("img")].map(image),
      controls: appHeader.querySelectorAll("a, button, input, select, textarea, [tabindex]").length } : null,
    topBar: topBar ? { box: box(topBar), images: topBar.querySelectorAll("img").length,
      control: topBar.querySelector("a, button")?.getAttribute("aria-label") ?? null } : null,
    firstShortcutTop: firstShortcut ? box(firstShortcut).y : null,
    viewportHeight: window.innerHeight,
  };
}

/** The screenshots this run's browser cases are expected to produce. */
function comparisonNames(rows) {
  return rows.flatMap(({ viewport, role, route, collapsed, pending }) => {
    const stem = `${viewport}/${role.toLowerCase()}/${slug(route)}`;
    return [`${stem}.png`, ...(collapsed ? [`${stem}-collapsed.png`] : []), ...(pending ? [`${stem}-pending.png`] : [])];
  });
}

async function captureEvidence(page, file, fullPage = false) {
  await captureAuditScreenshot(artifacts, relative(artifacts, file), (options) => page.screenshot(options), {
    written: managedOutput ? written : undefined, fullPage,
  });
}

/** A sidebar state attribute can update before the CSS width transition reaches the rail. */
async function waitForSidebar(page, state) {
  await page.waitForFunction((expectedState) => {
    const root = document.documentElement;
    const sidebar = document.querySelector("aside.app-desktop-sidebar");
    const expectedWidth = expectedState === "collapsed" ? 72 : 272;
    return root.dataset.desktopSidebar === expectedState && sidebar
      && Math.abs(sidebar.getBoundingClientRect().width - expectedWidth) < 0.5;
  }, state);
  return page.locator("aside.app-desktop-sidebar").evaluate((sidebar) => sidebar.getBoundingClientRect().width);
}

/** Invariants that hold before and after Phase VI.7; artwork-specific checks apply only where artwork is present. */
function assertHeaderPresentation(measured, viewport) {
  assert.equal(measured.headingCount, 1, "Exactly one visible page heading");
  assert(measured.contentHeader, "The heading sits in a section or header");
  assert(!measured.heading.clipped, "The page heading is not clipped");
  assert(!measured.artworkOverlapsHeading, "Header artwork does not overlap the heading");
  assert(!measured.artworkOutsideHeader, "Header artwork stays inside its header");
  for (const item of [...measured.artwork, ...(measured.appHeader?.artwork ?? [])]) {
    assert(item.loaded && item.alt === "" && item.hidden === "true" && !item.focusable, `Decorative, loaded, unfocusable artwork: ${item.src}`);
    assert.equal(item.box.width, item.box.height, `Square artwork: ${item.src}`);
  }
  if (viewport.width < 1024) {
    // ADR-0036: the root bar on root screens, the top bar on stack and flow screens, never both.
    assert.equal(Boolean(measured.appHeader), measured.screen === "root", "AppHeader shows on root screens only");
    if (measured.appHeader) {
      assert(measured.appHeader.box.height <= 56.5, `AppHeader keeps its 56px bar (${measured.appHeader.box.height})`);
      assert.equal(measured.appHeader.controls, 0, "AppHeader has no controls");
    }
    if (measured.topBar) assert.equal(measured.topBar.images, 0, "MobileTopBar carries no artwork");
  } else {
    assert.equal(measured.appHeader, null, "No AppHeader from lg");
  }
}

/**
 * Runs in the page (navigation profile). The desktop sidebar (brand row, workspace switch, every navigation link) and
 * the mobile bottom navigation: link identity, current state, icon slot, label, pending count or dot geometry, and every
 * image. Boxes are viewport CSS pixels rounded to 0.5. An image's slot is its box less its (negative) margins.
 */
function measureNavigationPresentation() {
  const round = (value) => Math.round(value * 2) / 2;
  const box = (element) => {
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return { x: round(rect.x), y: round(rect.y), width: round(rect.width), height: round(rect.height) };
  };
  const visible = (element) => Boolean(element) && element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
  const slot = (element) => {
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const [top, right, bottom, left] = ["Top", "Right", "Bottom", "Left"].map((side) => Number.parseFloat(style[`margin${side}`]) || 0);
    return { x: round(rect.x - left), y: round(rect.y - top), width: round(rect.width + left + right), height: round(rect.height + top + bottom) };
  };
  const icon = (element) => element ? {
    kind: element.tagName.toLowerCase(), src: element.tagName === "IMG" ? new URL(element.currentSrc || element.src).pathname : null,
    box: box(element), slot: slot(element),
  } : null;
  /** The pending mark of a link: the number in the sidebar, the dot on the bottom tabs. */
  const mark = (link, selector) => {
    const element = link.querySelector(selector);
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    const inView = rect.top >= 0 && rect.bottom <= window.innerHeight && rect.left >= 0 && rect.right <= window.innerWidth;
    const top = inView ? document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) : null;
    return { text: element.textContent, box: box(element), uncovered: inView ? Boolean(top && (top === element || element.contains(top))) : null };
  };
  const aside = [...document.querySelectorAll("aside.app-desktop-sidebar")].find(visible) ?? null;
  const bottom = [...document.querySelectorAll('nav[aria-label="เมนูหลักบนมือถือ"]')].find(visible) ?? null;
  const topBar = [...document.querySelectorAll("[data-mobile-top-bar]")].find(visible) ?? null;
  const sidebarLinks = aside ? [...aside.querySelectorAll("#desktop-application-navigation a")] : [];
  const images = [...(aside?.querySelectorAll("img") ?? []), ...(bottom?.querySelectorAll("img") ?? [])].map((image) => ({
    src: new URL(image.currentSrc || image.src).pathname, alt: image.getAttribute("alt"), hidden: image.getAttribute("aria-hidden"),
    loaded: image.complete && image.naturalWidth > 0, natural: image.naturalWidth, tabIndex: image.tabIndex,
    inCurrentLink: Boolean(image.closest('a[aria-current="page"]')), inBrand: Boolean(aside?.firstElementChild?.contains(image)), box: box(image),
  }));
  const brandRow = aside?.firstElementChild ?? null;
  const actionLink = aside?.querySelector("[data-navigation-action]") ?? null;
  return {
    screen: document.querySelector("[data-mobile-screen]")?.getAttribute("data-mobile-screen") ?? null,
    sidebarState: document.documentElement.getAttribute("data-desktop-sidebar"),
    sidebar: aside ? {
      box: box(aside),
      transition: getComputedStyle(aside).transitionDuration,
      brand: { box: box(brandRow), text: brandRow?.textContent ?? "", artwork: brandRow?.querySelector("img") ? new URL(brandRow.querySelector("img").src).pathname : null,
        toggle: brandRow?.querySelector("button")?.getAttribute("aria-label") ?? null },
      workspaceSwitch: [...aside.querySelectorAll('nav[aria-label="พื้นที่ใช้งาน"] a')].map((link) => ({
        href: link.getAttribute("href"), text: link.textContent, name: link.getAttribute("aria-label"), current: link.getAttribute("aria-current"),
        box: box(link), images: link.querySelectorAll("img").length,
      })),
      action: actionLink ? {
        href: actionLink.getAttribute("href"), name: actionLink.getAttribute("aria-label") ?? actionLink.textContent, label: actionLink.textContent || null,
        tooltip: actionLink.getAttribute("data-navigation-tooltip"), current: actionLink.getAttribute("aria-current"), box: box(actionLink),
        icon: icon(actionLink.firstElementChild), scrolls: Boolean(actionLink.closest("#desktop-application-navigation")),
      } : null,
      sections: [...aside.querySelectorAll("#desktop-application-navigation p[id^='navigation-section-']")].map((heading) => heading.textContent),
      links: sidebarLinks.map((link) => {
        const label = [...link.children].find((child) => child.tagName === "SPAN" && child.classList.contains("flex-1")) ?? null;
        const sectionId = link.closest("ul")?.getAttribute("aria-labelledby");
        const text = [label?.textContent, ...[...link.querySelectorAll(".sr-only")].map((node) => node.textContent)].filter(Boolean).join(" ");
        return {
          href: link.getAttribute("href"), name: link.getAttribute("aria-label") ?? text, label: label?.textContent ?? null,
          section: sectionId ? document.getElementById(sectionId)?.textContent : null,
          current: link.getAttribute("aria-current"), tooltip: link.getAttribute("data-navigation-tooltip"), box: box(link),
          icon: icon(link.firstElementChild), labelBox: box(label), count: mark(link, "[data-navigation-count]"),
          // Home and the group on the panel use the larger rows.
          primary: !sectionId || Boolean(link.closest("[data-navigation-primary]")),
        };
      }),
    } : null,
    bottom: bottom ? {
      box: box(bottom),
      tabs: [...bottom.querySelectorAll("a")].map((link) => {
        const iconSlot = link.querySelector("span.relative");
        return {
          href: link.getAttribute("href"), name: link.getAttribute("aria-label"), current: link.getAttribute("aria-current"), box: box(link),
          slot: box(iconSlot), icon: icon(iconSlot?.firstElementChild), labelBox: box(link.querySelector("span.truncate")),
          label: link.querySelector("span.truncate")?.textContent ?? null, dot: mark(link, "span.size-2.rounded-full"),
        };
      }),
    } : null,
    topBarImages: topBar ? topBar.querySelectorAll("img").length : null,
    dotAnimation: (() => {
      const mark = document.querySelector("nav[aria-label='เมนูหลักบนมือถือ'] span.size-2.rounded-full");
      return mark && visible(mark) ? getComputedStyle(mark).animationName : null;
    })(),
    images,
  };
}

/** Confirm the measured names using Playwright's accessible-name matching on the same links. */
async function assertNavigationAccessibleNames(page, measured) {
  const groups = [
    ["#desktop-application-navigation a", measured.sidebar?.links],
    ["aside.app-desktop-sidebar [data-navigation-action]", measured.sidebar?.action && [measured.sidebar.action]],
    ['aside.app-desktop-sidebar nav[aria-label="พื้นที่ใช้งาน"] a', measured.sidebar?.workspaceSwitch?.map((link) => ({
      name: link.name ?? link.text,
    }))],
    ['nav[aria-label="เมนูหลักบนมือถือ"] a', measured.bottom?.tabs],
  ];
  for (const [selector, links] of groups) {
    if (!links) continue;
    const anchors = page.locator(selector);
    await Promise.all(links.map(async ({ name }, index) => {
      const matches = await anchors.nth(index).and(page.getByRole("link", { name, exact: true })).count();
      assert.equal(matches, 1, `Accessible name differs for link ${index + 1} in ${selector}: ${name}`);
    }));
  }
}

/**
 * Opens the desktop account menu, measures it and closes it with Escape. The panel is inside the viewport and on top
 * at its corners and centre, so neither the sidebar nor the page covers it.
 */
async function exerciseAccountMenu(page, capture) {
  const button = page.locator("aside.app-desktop-sidebar button[aria-expanded]").last();
  await button.click();
  assert.equal(await button.getAttribute("aria-expanded"), "true", "The account button opens its panel");
  await capture();
  const measured = await button.evaluate((element) => {
    const panel = document.getElementById(element.getAttribute("aria-controls"));
    const rect = panel.getBoundingClientRect();
    const [x, y] = [rect.x + rect.width / 2, rect.y + rect.height / 2];
    const points = [[rect.left + 8, rect.top + 8], [rect.right - 8, rect.top + 8], [x, y], [rect.left + 8, rect.bottom - 8], [rect.right - 8, rect.bottom - 8]];
    const rows = [...panel.querySelectorAll("a, button")];
    return {
      current: element.getAttribute("aria-current"),
      links: [...panel.querySelectorAll("a")].map((link) => ({ href: link.getAttribute("href"), label: link.textContent, current: link.getAttribute("aria-current") })),
      logout: panel.querySelector("button[type='submit']")?.textContent ?? null,
      buttonHeight: element.getBoundingClientRect().height,
      rowHeight: Math.min(...rows.map((row) => row.getBoundingClientRect().height)),
      fits: rect.left >= 0 && rect.top >= 0 && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight && panel.scrollHeight <= panel.clientHeight,
      onTop: points.every(([left, top]) => panel.contains(document.elementFromPoint(left, top))),
    };
  });
  const { buttonHeight, rowHeight, fits, onTop, ...account } = measured;
  assert(buttonHeight >= 44 && rowHeight >= 44, `Account button and rows keep 44 px (${buttonHeight}, ${rowHeight})`);
  assert(fits, "The account panel is inside the viewport");
  assert(onTop, "Nothing covers the account panel");
  // Keyboard: the rows follow the button, and Escape returns to it.
  await page.keyboard.press("Tab");
  assert(await button.evaluate((element) => document.getElementById(element.getAttribute("aria-controls"))?.contains(document.activeElement)), "Tab moves from the button into the panel");
  await page.keyboard.press("Escape");
  assert.equal(await button.getAttribute("aria-expanded"), "false", "Escape closes the account panel");
  assert(await button.evaluate((element) => document.activeElement === element), "Escape returns the focus to the account button");
  await button.blur();
  await page.mouse.move(1, 1);
  return account;
}

/** Invariants that hold before and after Phase VI.8 (ADR-0036, UI-4.1); artwork checks apply where artwork exists. */
function assertNavigationPresentation(measured, viewport, { reducedMotion = false } = {}) {
  for (const image of measured.images) {
    assert(image.loaded && image.alt === "" && image.hidden === "true" && image.tabIndex < 0, `Decorative, loaded, unfocusable navigation image: ${image.src}`);
    assert.equal(image.box.width, image.box.height, `Square navigation image: ${image.src}`);
    // Compact artwork appears only on a current link; the brand mark is the only other image.
    assert(image.inCurrentLink || image.inBrand, `Navigation artwork outside the current link: ${image.src}`);
  }
  if (measured.topBarImages !== null) assert.equal(measured.topBarImages, 0, "MobileTopBar carries no artwork");
  if (viewport.width >= 1024) {
    const sidebar = measured.sidebar;
    assert(sidebar, "Desktop shows the sidebar");
    assert.equal(measured.bottom, null, "No bottom navigation from lg");
    const collapsed = measured.sidebarState === "collapsed";
    assert.equal(sidebar.box.width, collapsed ? 72 : 272, `Sidebar width (${measured.sidebarState})`);
    assert.equal(sidebar.brand.box.height, 72, "Brand row keeps 72 px");
    if (collapsed) assert.equal(sidebar.brand.artwork, null, "Collapsed brand row shows the toggle only");
    if (reducedMotion) assert.equal(sidebar.transition.split(",").every((value) => Number.parseFloat(value) === 0), true, "Reduced motion: no sidebar transition");
    for (const link of sidebar.links) {
      // A --baseline capture may predate the two row sizes; both are at least 36 px in every version.
      const minimum = link.primary && !baseline ? 44 : 36;
      assert(link.box.height >= minimum, `Navigation row keeps at least ${minimum} px: ${link.href}`);
      assert.deepEqual([link.icon.slot.width, link.icon.slot.height], [20, 20], `Icon slot stays 20 px: ${link.href}`);
      if (collapsed) {
        // The count never moves the icon from the centre.
        assert(baseline || Math.abs(link.icon.slot.x + 10 - (link.box.x + link.box.width / 2)) <= 1, `Rail icon is centred: ${link.href}`);
        assert(link.name && link.tooltip, `Rail link keeps its name and tooltip: ${link.href}`);
      }
      if (link.count) {
        const { box: pill, uncovered } = link.count;
        assert(pill.x >= link.box.x && pill.y >= link.box.y && pill.x + pill.width <= link.box.x + link.box.width
          && pill.y + pill.height <= link.box.y + link.box.height, `Pending count stays inside the link: ${link.href}`);
        assert(uncovered !== false, `Pending count is covered: ${link.href}`);
      }
    }
    if (sidebar.action) {
      const { box: button, icon: glyph, scrolls } = sidebar.action;
      assert.equal(button.height, 44, "Action button keeps 44 px");
      assert.equal(scrolls, false, "Action button stays outside the scrolling list");
      assert(button.x >= 0 && button.x + button.width <= sidebar.box.width, "Action button fits the sidebar");
      if (collapsed) {
        assert.equal(button.width, 44, "Rail action button is 44 px wide");
        assert(Math.abs(glyph.slot.x + 10 - (button.x + 22)) <= 1, "Rail action icon is centred");
      }
    }
    if (!collapsed) {
      const offsets = new Set(sidebar.links.map(({ box: row, labelBox }) => labelBox.x - row.x));
      assert.equal(offsets.size, 1, `Every label starts at the same offset, active or not (${[...offsets].join(", ")})`);
    }
  } else {
    assert.equal(measured.sidebar, null, "No sidebar below lg");
    assert.equal(Boolean(measured.bottom), measured.screen !== "flow", "Bottom tabs on root and stack screens only");
    if (measured.bottom) {
      assert.equal(measured.bottom.box.height, 64, "Bottom navigation keeps 64 px");
      for (const tab of measured.bottom.tabs) {
        assert.deepEqual([tab.slot.width, tab.slot.height], [20, 20], `Tab icon slot stays 20 px: ${tab.href}`);
        assert(tab.box.height >= 44, `Tab keeps a 44 px target: ${tab.href}`);
        if (tab.dot?.uncovered === false) assert.fail(`Pending dot is covered: ${tab.href}`);
      }
    }
  }
  if (reducedMotion && measured.dotAnimation !== null) assert.equal(measured.dotAnimation, "none", "Reduced motion: no pending pulse");
}

function listen(server) {
  return new Promise((done, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => done(server.address().port));
  });
}
function inside(parent, child) {
  const path = relative(parent, child);
  return path && !isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`);
}
function slug(route) {
  return route.replace(/^\//u, "").replaceAll("/", "__").replace(/[^\w[\].-]/gu, "-") || "root";
}

/** @returns {Array<{ route: string, viewport: string, reason: string, removedBy: string }>} */
function readAllowlist() {
  const entries = JSON.parse(readFileSync(allowlistPath, "utf8"));
  assert(Array.isArray(entries), "mobile-layout-known-overflow.json must be an array");
  const routes = new Set(ROUTE_LIST.map(({ path }) => path));
  const phones = new Set(VIEWPORTS.filter(({ phone }) => phone).map(({ name }) => name));
  const keys = new Set();
  for (const entry of entries) {
    assert(entry && typeof entry === "object", "Each allowlist entry must be an object");
    assert.deepEqual(Object.keys(entry).sort(), ["reason", "removedBy", "route", "viewport"], "Allowlist entries have exactly route, viewport, reason, removedBy");
    assert(routes.has(entry.route), `Allowlisted route is not audited: ${entry.route}`);
    assert(phones.has(entry.viewport), `Allowlisted viewport is not a phone viewport: ${entry.viewport}`);
    assert(typeof entry.reason === "string" && entry.reason.trim().length > 0, `Allowlist entry needs a reason: ${entry.route}`);
    assert(/^M\d+(?:-\d+[a-z]?)?$/u.test(entry.removedBy), `removedBy must name the redesign phase that removes it (e.g. M5 or M6-3): ${entry.route}`);
    const key = `${entry.viewport} ${entry.route}`;
    assert(!keys.has(key), `Duplicate allowlist entry: ${key}`);
    keys.add(key);
  }
  return entries;
}

/** Runs in the page: the deepest visible elements that extend past the viewport, outside any clipping scroller. */
function measureOverflow() {
  const limit = window.innerWidth + 1;
  const scrollWidth = document.documentElement.scrollWidth;
  if (scrollWidth <= limit) return null;
  const clipped = (element) => {
    for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      if (["auto", "scroll", "hidden", "clip"].includes(getComputedStyle(parent).overflowX) && parent.getBoundingClientRect().right <= limit) return true;
    }
    return false;
  };
  const offenders = [...document.body.querySelectorAll("*")].filter((element) => {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.right > limit && !clipped(element);
  });
  const offending = new Set(offenders);
  const deepest = offenders.filter((element) => ![...element.querySelectorAll("*")].some((child) => offending.has(child)));
  return {
    scrollWidth,
    innerWidth: window.innerWidth,
    elements: deepest.slice(0, 8).map((element) => ({
      tag: element.tagName.toLowerCase(),
      id: element.id || null,
      classPrefix: (element.getAttribute("class") ?? "").slice(0, 60) || null,
      text: (element.textContent ?? "").replace(/\s+/gu, " ").trim().slice(0, 40) || null,
      right: Math.round(element.getBoundingClientRect().right),
    })),
  };
}

/** @returns {Promise<void>} */
export async function runBrowserHarness(tutorial) {
if (tutorial) tutorial.trace.stage = "lock";
await lockDisposableDatabase();
if (tutorial) tutorial.trace.stage = "database";
const allowlist = readAllowlist();
const { chromium } = process.env.DEMI_PLAYWRIGHT_MODULE
  ? await import(pathToFileURL(resolve(process.env.DEMI_PLAYWRIGHT_MODULE)).href)
  : require("playwright");
const environment = { ...readCommittedIntegrationEnvironment(), NODE_ENV: "test" };
assertDisposableIntegrationEnvironment(environment);
const { PrismaClient } = require("@prisma/client");
const database = new PrismaClient({ datasources: { db: { url: environment.DATABASE_URL } } });

const keypair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const password = randomBytes(24).toString("base64url");
const secret = randomBytes(32).toString("base64url");
// Distinct key for short-lived cursors, buckets and bindings; must never equal the identity secret.
const signingSecret = randomBytes(32).toString("base64url");
// ADR-0037: a run-scoped national ID keyring (32 random bytes, base64), distinct from every other secret.
const nationalIdKeys = `1:${randomBytes(32).toString("base64")}`;
/** providerLoginAlias -> synthetic Supabase session; access token -> user. */
const sessionsByAlias = new Map();
const usersByToken = new Map();
/** What the synthetic provider answers to a logout request; the device exercise also makes it fail. */
let providerLogoutStatus = 204;
/** When set, takes over the next logout request alone: it reports the arrival and waits for its own status. */
let heldProviderLogout = null;
function holdNextProviderLogout() {
  const arrived = Promise.withResolvers();
  const answer = Promise.withResolvers();
  heldProviderLogout = { arrived: arrived.resolve, answer: answer.promise };
  return { arrived: arrived.promise, release: answer.resolve };
}
const provider = createServer(async (request, response) => {
  const url = new URL(request.url, "http://local.invalid");
  let status = 404;
  let body = { code: "not_found" };
  if (url.pathname.endsWith("/jwks.json") || url.pathname.endsWith("/keys")) {
    status = 200;
    body = { keys: [{ ...keypair.publicKey.export({ format: "jwk" }), kid: "mobile-layout", alg: "RS256", use: "sig" }] };
  } else if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const input = JSON.parse(raw);
    const session = sessionsByAlias.get(input.email);
    status = session && input.password === password ? 200 : 400;
    body = status === 200 ? session : { code: "invalid_credentials", msg: "Synthetic credentials rejected" };
  } else if (url.pathname === "/auth/v1/user") {
    const user = usersByToken.get((request.headers.authorization ?? "").replace(/^Bearer /u, ""));
    status = user ? 200 : 401;
    body = user ?? { code: "session_not_found", message: "Synthetic session expired" };
  } else if (url.pathname === "/auth/v1/logout" && request.method === "POST") {
    const held = heldProviderLogout;
    heldProviderLogout = null;
    held?.arrived();
    status = held ? await held.answer : providerLogoutStatus;
    body = status === 204 ? null : { code: "unexpected_failure", message: "Synthetic logout failure" };
  }
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "x-supabase-api-version": "2024-01-01" });
  response.end(body === null ? undefined : JSON.stringify(body));
});

function syntheticSession(authUrl, account) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: `${authUrl}/auth/v1`, aud: "authenticated", sub: account.authSubject, role: "authenticated", session_id: randomUUID(), iat: now, exp: now + 3600 };
  const signingInput = [Buffer.from(JSON.stringify({ alg: "RS256", kid: "mobile-layout", typ: "JWT" })).toString("base64url"), Buffer.from(JSON.stringify(claims)).toString("base64url")].join(".");
  const token = `${signingInput}.${sign("RSA-SHA256", Buffer.from(signingInput), keypair.privateKey).toString("base64url")}`;
  const user = { id: account.authSubject, aud: "authenticated", role: "authenticated", email: account.providerLoginAlias,
    app_metadata: { provider: "email", providers: ["email"] }, user_metadata: {}, identities: [], created_at: new Date().toISOString(), is_anonymous: false };
  usersByToken.set(token, user);
  sessionsByAlias.set(account.providerLoginAlias, { access_token: token, refresh_token: `synthetic-refresh-${account.role}`, token_type: "bearer", expires_in: 3600, expires_at: claims.exp, user });
}

let temporary;
let server;
let browser;
let fixturePrisma;
const results = [];
let run = { failed: false };
let prepared = false;
try {
  // Before any database, server or browser work, so an unusable output directory fails fast.
  if (managedOutput) {
    prepareOutputDirectory(artifacts);
    prepared = true;
  }
  await assertDisposableIntegrationDatabase(database);
  progress(`Disposable PostgreSQL verified; ${availableParallelism()} logical CPUs, ${Math.floor(freemem() / 2 ** 20)} MiB free`);
  const providerPort = await listen(provider);
  const authUrl = `http://127.0.0.1:${providerPort}`;
  const jwks = await fetch(`${authUrl}/auth/v1/.well-known/jwks.json`, { signal: AbortSignal.timeout(5_000) });
  assert(jwks.ok, `Synthetic authentication provider probe returned ${jwks.status}`);
  await jwks.arrayBuffer();
  progress("Synthetic authentication provider ready");
  const publicSupabase = { NEXT_PUBLIC_SUPABASE_URL: authUrl, NEXT_PUBLIC_SUPABASE_ANON_KEY: "sb_publishable_mobile_layout" };

  // Seed through the application services in this process, against the same disposable target only.
  Object.assign(process.env, environment, publicSupabase, { IDENTITY_HASH_SECRET: secret, DEMI_APP_SIGNING_SECRET: signingSecret, DEMI_NATIONAL_ID_KEYS: nationalIdKeys, DEMI_NATIONAL_ID_KEY_CURRENT: "1" });
  const { createJiti } = require("jiti");
  const jiti = createJiti(import.meta.url, {
    alias: { "@": resolve(root, "src"), "server-only": resolve(root, "node_modules/server-only/empty.js") },
    interopDefault: true,
  });
  const resetDisposableDatabase = await jiti.import(resolve(root, "tests/integration/database-isolation.global-setup.ts"), { default: true });
  async function provision() {
    if (tutorial) tutorial.trace.stage = "fixture";
    sessionsByAlias.clear();
    usersByToken.clear();
    await resetDisposableDatabase();
    const { seedMobileLayoutFixture } = await jiti.import(resolve(root, "tests/mobile-layout/mobile-layout-fixture.ts"));
    fixturePrisma = (await jiti.import(resolve(root, "src/lib/db/prisma.ts"))).getPrisma();
    const fixture = await seedMobileLayoutFixture({ tutorialIntake: tutorial?.intake, tutorialClosing: tutorial?.closing, tutorialStage: tutorial?.stage, homeOnly: profileMode && !searchProfile && !devicesProfile, longNamePatient: headerProfile || searchProfile });
    if (tutorial?.intake) {
      assert(fixture.intakeRelationshipId);
      fixture.relationshipId = fixture.intakeRelationshipId;
    }
    for (const account of fixture.accounts) syntheticSession(authUrl, account);
    // The Terms version the fixture accepted (the same query as tests/integration/support/legal.ts).
    const terms = await database.legalDocumentVersion.findFirst({
      where: { kind: "TERMS", status: "PUBLISHED" }, orderBy: { publishedAt: "desc" }, select: { id: true, versionLabel: true },
    });
    assert(terms, "No published TERMS version in the disposable database");
    const placeholderValues = {
      "[rel]": fixture.relationshipId, "[pid]": fixture.programId, "[aid]": fixture.appointmentId, "[terms-label]": terms.versionLabel,
      "[terms-id]": terms.id, "[hid]": fixture.hospitalId, "[followup]": fixture.followupId, "[goal]": fixture.goalPlanId,
      "[screening]": fixture.screeningId, "[report]": fixture.supportReportId, "[content]": fixture.contentId, "[onboarding]": fixture.onboardingId,
      "[osm-rel]": fixture.osmRelationshipId, "[member-rel]": fixture.memberRelationshipId, "[caregiver-rel]": fixture.caregiverRelationshipId,
      "[grant]": fixture.grantId, "[net-rel]": fixture.networkRelationshipId, "[net-pid]": fixture.networkProgramId,
      "[net-goal]": fixture.networkGoalPlanId, "[net-followup]": fixture.networkFollowupId,
    };
    assert.deepEqual(Object.keys(placeholderValues).sort(), [...PLACEHOLDERS].sort(), "Every route placeholder needs a value");
    const resolveRoute = (pattern) => Object.entries(placeholderValues).reduce((path, [placeholder, value]) => path.replace(placeholder, encodeURIComponent(value)), pattern);
    const evidenceLocators = { ...placeholderValues, "[network-hid]": fixture.networkHospitalId, ...fixture.homeLocators };
    const unresolve = (path) => Object.entries(evidenceLocators).reduce((result, [placeholder, value]) => result.replaceAll(encodeURIComponent(value), placeholder), path);
    return { fixture, resolveRoute, unresolve };
  }
  const { fixture, resolveRoute, unresolve } = await provision();
  if (tutorial) tutorial.trace.stage = "server";

  // A disposable copy keeps the developer's .env files and .next cache out of the run.
  temporary = mkdtempSync(resolve(tmpdir(), "demi-mobile-layout-"));
  assert(inside(resolve(tmpdir()), resolve(temporary)));
  const files = spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { cwd: root, encoding: "utf8", windowsHide: true });
  assert.equal(files.status, 0);
  for (const name of new Set(files.stdout.split("\0").filter(Boolean))) {
    if (name === ".env" || name.startsWith(".env.") || name.startsWith(".git/") || name.startsWith("node_modules/") || name.startsWith(".next/") || name.startsWith(".artifacts/")) continue;
    const target = resolve(temporary, name);
    assert(inside(temporary, target));
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(resolve(root, name), target);
  }
  symlinkSync(resolve(root, "node_modules"), resolve(temporary, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  if (baseline) {
    // Before captures: every app/ and src/ file that differs from <baseline> takes its baseline content, and a file
    // the baseline lacks is left out of the copy. The fixture, routes and harness stay current.
    const changed = spawnSync("git", ["diff", "--name-only", "-z", baseline, "--", "app", "src"], { cwd: root, encoding: "utf8", windowsHide: true });
    assert.equal(changed.status, 0, changed.stderr);
    const added = spawnSync("git", ["ls-files", "--others", "--exclude-standard", "-z", "--", "app", "src"], { cwd: root, encoding: "utf8", windowsHide: true });
    assert.equal(added.status, 0, added.stderr);
    for (const name of new Set([...changed.stdout.split("\0"), ...added.stdout.split("\0")].filter(Boolean))) {
      const target = resolve(temporary, name);
      assert(inside(temporary, target));
      const original = spawnSync("git", ["show", `${baseline}:${name}`], { cwd: root, encoding: "buffer", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
      if (original.status === 0) {
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, original.stdout);
      } else if (existsSync(target)) {
        rmSync(target);
      }
    }
  }
  {
    // Both modes use the default Turbopack bundler, as the CI Production Build does. Turbopack resolves nothing
    // outside its root and the linked node_modules lives in the repository, so the root is the nearest directory
    // containing both trees. These are the only changes to the copy.
    const commonRoot = (() => {
      let candidate = resolve(root);
      while (!inside(candidate, temporary)) candidate = dirname(candidate);
      return candidate.replaceAll("\\", "/");
    })();
    const configPath = resolve(temporary, "next.config.ts");
    const config = readFileSync(configPath, "utf8");
    assert(config.includes("const nextConfig: NextConfig = {"), "next.config.ts no longer declares nextConfig as expected");
    writeFileSync(configPath, config.replace("const nextConfig: NextConfig = {",
      // The dev indicator would cover content in screenshots.
      `const nextConfig: NextConfig = { devIndicators: false, turbopack: { root: ${JSON.stringify(commonRoot)}${workspaceLiff ? ', resolveAlias: { "@line/liff": "./tests/fixtures/workspace-liff-sdk.mjs" }' : ""} }, outputFileTracingRoot: ${JSON.stringify(commonRoot)},`), "utf8");
  }
  const portProbe = createServer();
  const port = await listen(portProbe);
  await new Promise((done) => portProbe.close(done));
  const publicHost = "demi.example.org";
  // Production keeps the canonical-host guard: Chromium resolves the public host to this loopback server.
  const base = production ? `http://${publicHost}` : `http://127.0.0.1:${port}`;
  const system = Object.fromEntries(Object.entries(process.env).filter(([name]) => ["PATH", "Path", "PATHEXT", "SystemRoot", "WINDIR", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ComSpec"].includes(name)));
  const nextBin = resolve(root, "node_modules/next/dist/bin/next");
  // CORE deployment variables (src/lib/env/deployment-environment.ts) with synthetic, run-scoped values. The
  // service-role key only reaches the local synthetic provider. LINE variables are set only for --liff, with synthetic
  // LIFF IDs of the same shape as scripts/workspace-liff-browser.mjs.
  const serverEnvironment = { ...system, ...environment, ...publicSupabase, NODE_ENV: production ? "production" : "development", NEXT_TELEMETRY_DISABLED: "1",
    IDENTITY_HASH_SECRET: secret, DEMI_APP_SIGNING_SECRET: signingSecret, DEMI_NATIONAL_ID_KEYS: nationalIdKeys, DEMI_NATIONAL_ID_KEY_CURRENT: "1", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_mobile_layout", SUPABASE_PATIENT_EVIDENCE_BUCKET: "patient-evidence",
    DEMI_HOSPITAL_REPORTING_CURSOR_SECRET: randomBytes(32).toString("base64url"), DEMI_LINE_PUBLIC_ORIGIN: "https://demi.example.org",
    ...(workspaceLiff ? { DEMI_LINE_LOGIN_CHANNEL_ID: "1000000001", NEXT_PUBLIC_DEMI_LINE_LIFF_ID: "1000000001-Account", NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID: WORKSPACE_LIFF_ID } : {}) };
  if (production) {
    const build = spawnSync(process.execPath, [nextBin, "build"], { cwd: temporary, windowsHide: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 600_000,
      env: { ...serverEnvironment, NODE_OPTIONS: "--max-old-space-size=4096" } });
    if (build.status !== 0) throw new Error(`Isolated production build failed: ${`${build.stdout}${build.stderr}`.slice(-4000)}`);
  }
  server = spawn(process.execPath, [nextBin, production ? "start" : "dev", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: temporary, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: serverEnvironment,
  });
  let output = "";
  server.stdout.on("data", (chunk) => { output = (output + chunk).slice(-12000); });
  server.stderr.on("data", (chunk) => { output = (output + chunk).slice(-12000); });
  const deadline = Date.now() + 60000;
  while (!output.includes("Ready in")) {
    if (server.exitCode !== null || server.signalCode !== null || Date.now() > deadline) throw new Error(`Isolated Next startup failed: ${output.slice(-2000)}`);
    await new Promise((done) => setTimeout(done, 200));
  }
  progress("Next server ready; launching Chromium");
  browser = await chromium.launch({ headless: true, timeout: stepTimeout, args: production ? [`--host-resolver-rules=MAP ${publicHost}:80 127.0.0.1:${port}, EXCLUDE localhost`] : [],
    ...(process.env.DEMI_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEMI_CHROMIUM_EXECUTABLE } : {}) });

  async function signIn(account) {
    if (tutorial) tutorial.trace.stage = "authentication";
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    let failure;
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(stepTimeout);
      await page.goto(`${base}/login`);
      await page.locator("#nationalId").fill(account.identity);
      await page.locator("#password").fill(password);
      await page.locator('button[type="submit"]').click();
      await page.waitForURL((url) => url.pathname.startsWith("/app"));
      return await context.storageState();
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      await context.close().catch((error) => {
        if (tutorial) tutorial.trace.cleanup = true;
        if (!failure) throw error;
      });
    }
  }

  const states = { PUBLIC: undefined };
  for (const account of fixture.accounts) {
    assert(!(account.role in states), `Two fixture accounts share the role key ${account.role}`);
    if (tutorial ? account.role === tutorial.role : !profileMode || account.role in ROUTES) {
      progress(`Authenticating ${account.role}`);
      states[account.role] = await signIn(account);
    } else {
      states[account.role] = undefined;
    }
  }
  progress("Fixture authentication complete");
  const expectedRoles = [...new Set([...ROLES, ...Object.keys(ROUTES), ...(searchProfile ? ["PATIENT_LONG_NAME"] : [])])];
  assert.deepEqual(Object.keys(states).sort(), expectedRoles.sort(), "Every audited role needs exactly one fixture account (PUBLIC needs none)");
  if (tutorial) {
    assert(states[tutorial.role]);
    const seenRelationships = new Set([fixture.relationshipId]);
    await tutorial.record({ browser, base, storageState: states[tutorial.role], resolveRoute }, async () => {
      const fresh = await provision();
      assert(!seenRelationships.has(fresh.fixture.relationshipId), "Tutorial fixture was reused");
      seenRelationships.add(fresh.fixture.relationshipId);
      const account = fresh.fixture.accounts.find(candidate => candidate.role === tutorial.role);
      assert(account);
      const verifyOutcome = await tutorial.verifyFixture(fixturePrisma, fresh.fixture);
      return { browser, base, storageState: await signIn(account), resolveRoute: fresh.resolveRoute, verifyOutcome };
    });
    tutorial.trace.stage = "cleanup";
  } else {
  const knownOverflow = new Set(allowlist.map(({ viewport, route }) => `${viewport} ${route}`));
  const viewports = homeOnly ? homeViewports : headerProfile ? HEADER_AUDIT_VIEWPORTS
    : navigationProfile ? navigationAuditViewports({ liff: workspaceLiff }) : searchProfile ? SEARCH_DIRECTORY_VIEWPORTS : devicesProfile ? DEVICES_VIEWPORTS : VIEWPORTS;
  // --devices --widths 390,1440 rechecks only the named widths.
  const widths = devicesProfile && process.argv.includes("--widths") ? (argument("--widths") ?? "").split(",").map(Number) : null;
  assert(!widths || widths.every((width) => viewports.some((viewport) => viewport.width === width)), "--widths names widths of the devices profile");
  const runViewports = desktopOnly ? viewports.filter(({ width }) => isDesktopRecheckWidth(width))
    : widths ? viewports.filter(({ width }) => widths.includes(width)) : viewports;
  for (const viewport of runViewports) {
    const reducedMotion = (navigationProfile && viewport.width === NAVIGATION_REDUCED_MOTION_WIDTH) || (searchProfile && viewport.width === 430);
    for (const [role, patterns] of Object.entries(ROUTES)) {
      const context = await browser.newContext({
        ...(states[role] ? { storageState: states[role] } : {}),
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: viewport.phone && !profileMode ? 3 : 1,
        isMobile: viewport.phone,
        hasTouch: viewport.phone,
        ...(reducedMotion ? { reducedMotion: "reduce" } : {}),
      });
      const liffEvents = [];
      if (workspaceLiff) {
        await context.exposeBinding("__liffEvent", (_source, kind, path, id) => { liffEvents.push({ kind, path, id }); });
        await context.route("**/__line_sdk/**", (route) => route.fulfill({ status: 200, body: "{}" }));
      }
      const page = await context.newPage();
      page.setDefaultTimeout(stepTimeout);
      for (const pattern of patterns) {
        const result = { viewport: viewport.name, role, route: pattern, status: "ok", overflow: null, detail: null };
        const firstEvent = liffEvents.length;
        let stage = "document request";
        try {
          const requested = resolveRoute(pattern);
          if (workspaceLiff) progress(`Opening mocked LIFF ${role} ${viewport.name} ${pattern}`);
          // A LIFF launch is a primary redirect to the Endpoint `/` with `liff.state`; the mocked SDK then performs the
          // secondary redirect and the destination document initializes before its protected RSC request.
          const response = workspaceLiff
            ? await page.goto(`${base}/?liff.state=${encodeURIComponent(requested)}`, { waitUntil: "domcontentloaded" })
            : await page.goto(`${base}${requested}`, { waitUntil: "networkidle" });
          if (workspaceLiff) {
            stage = "SDK secondary redirect";
            await page.waitForURL((url) => url.pathname === requested.split("?")[0] && url.searchParams.get("liff.hback") === "2",
              { waitUntil: "domcontentloaded" });
            stage = "destination SDK initialization and protected document readiness";
            await page.locator("#application-main-content h1:visible").first().waitFor();
          }
          if (homeOnly && response?.ok()) {
            await page.locator(pattern === "/app/personal" ? "#personal-home-heading" : "#work-home-heading").waitFor();
          }
          if (headerProfile && response?.ok()) {
            await page.locator("#application-main-content h1:visible").first().waitFor();
            // Header artwork sits in the first viewport, so its lazy images load; wait for them before measuring.
            await page.waitForFunction(() => [...document.querySelectorAll("#application-main-content h1")]
              .flatMap((heading) => [...(heading.closest("section, header")?.querySelectorAll("img") ?? [])])
              .concat([...document.querySelectorAll("header.app-shell-header img")])
              .filter((image) => image.getClientRects().length > 0).every((image) => image.complete));
          }
          if (evidenceProfile && response?.ok()) {
            // A page that opens a modal on arrival (the Patient import rules) would hide its header and block the
            // sidebar toggle. Close it as a user would: the close button, or for the required acknowledgement (client
            // state only) its checkbox and "รับทราบและเริ่มนำเข้า". The summary records which dialog was closed.
            const openDialog = page.locator("dialog[open]");
            if (await openDialog.count() > 0) {
              const dialog = openDialog.first();
              result.closedDialog = (await dialog.locator("h2").first().textContent())?.trim() ?? "dialog";
              const close = dialog.getByRole("button", { name: "ปิดหน้าต่าง" });
              if (await close.isEnabled()) {
                await close.click();
              } else {
                await dialog.getByRole("checkbox").check();
                await dialog.getByRole("button", { name: "รับทราบและเริ่มนำเข้า" }).click();
              }
              await page.locator("dialog[open]").waitFor({ state: "detached" }).catch(() => page.locator("dialog[open]").waitFor({ state: "hidden" }));
            }
          }
          if (workspaceLiff) {
            const events = liffEvents.slice(firstEvent);
            const resolved = events.find(({ kind, path }) => kind === "init:resolved" && path.startsWith(`${requested}?`));
            assert(events.some(({ kind, id }) => kind === "sdk:secondary" && id === WORKSPACE_LIFF_ID), "The SDK did not perform the Workspace secondary redirect");
            assert(resolved?.id === WORKSPACE_LIFF_ID, "The destination document did not initialize the Workspace LIFF");
            result.transport = "workspace-liff";
          }
          stage = "fonts and visual measurement";
          await page.waitForFunction(() => document.fonts.status === "loaded");
          const landing = new URL(page.url());
          const landed = landing.pathname;
          const destination = new URL(resolveRoute(EXPECTED_REDIRECTS[pattern] ?? pattern), base);
          if (!response || response.status() >= 400) {
            result.status = "error";
            result.detail = `HTTP ${response?.status() ?? "no response"}`;
            // The isolated server's recent output names the failing module; it holds fixture data only.
            console.error(output.slice(-3000));
          } else if (landed !== destination.pathname
            || [...destination.searchParams].some(([name, value]) => landing.searchParams.get(name) !== value)) {
            result.status = "error";
            result.detail = `redirected to ${unresolve(landed)}`;
          }
          const file = resolve(artifacts, viewport.name, role.toLowerCase(), `${slug(pattern)}.png`);
          if (navigationProfile && response?.ok()) {
            // Navigation images sit in the first viewport; wait for them before the capture and the measurement.
            await page.waitForFunction(() => [...document.querySelectorAll("aside.app-desktop-sidebar img, nav[aria-label='เมนูหลักบนมือถือ'] img")]
              .filter((image) => image.getClientRects().length > 0).every((image) => image.complete));
          }
          // The header and navigation profiles keep the first viewport: the header, sidebar and bottom tabs.
          await captureEvidence(page, file, !evidenceProfile || searchProfile || devicesProfile);
          if (navigationProfile && result.status === "ok") {
            const unresolveLinks = (measured) => ({
              ...measured,
              sidebar: measured.sidebar && { ...measured.sidebar,
                action: measured.sidebar.action && { ...measured.sidebar.action, href: unresolve(measured.sidebar.action.href ?? "") },
                links: measured.sidebar.links.map((link) => ({ ...link, href: unresolve(link.href ?? "") })),
                workspaceSwitch: measured.sidebar.workspaceSwitch.map((link) => ({ ...link, href: unresolve(link.href ?? "") })) },
              bottom: measured.bottom && { ...measured.bottom, tabs: measured.bottom.tabs.map((tab) => ({ ...tab, href: unresolve(tab.href ?? "") })) },
            });
            result.reducedMotion = reducedMotion;
            result.navigation = unresolveLinks(await page.evaluate(measureNavigationPresentation));
            assertNavigationPresentation(result.navigation, viewport, { reducedMotion });
            if (!baseline) await assertNavigationAccessibleNames(page, result.navigation);
            // Keyboard: the current link is reached with Tab and shows its focus ring.
            const current = page.locator("aside.app-desktop-sidebar #desktop-application-navigation a[aria-current='page']:visible, nav[aria-label='เมนูหลักบนมือถือ'] a[aria-current='page']:visible").first();
            if (await current.count() > 0) {
              await current.focus();
              await page.keyboard.press("Shift+Tab");
              await page.keyboard.press("Tab");
              result.navigation.focus = await current.evaluate((link) => ({
                focused: document.activeElement === link, focusVisible: link.matches(":focus-visible"), ring: getComputedStyle(link).boxShadow !== "none",
              }));
              assert.deepEqual(result.navigation.focus, { focused: true, focusVisible: true, ring: true }, "The current navigation link is tabbable with a visible focus ring");
              await current.blur();
            }
            const accountMenu = async (measured, state) => {
              if (baseline || !measured.sidebar) return;
              const accountFile = file.replace(/\.png$/u, `-${state}.png`);
              measured.sidebar.account = await exerciseAccountMenu(page, () => captureEvidence(page, accountFile));
            };
            await accountMenu(result.navigation, "account");
            const sidebarToggle = page.getByRole("button", { name: "ย่อเมนู" });
            if (NAVIGATION_AUDIT_COLLAPSED_WIDTHS.includes(viewport.width) && await sidebarToggle.isVisible()) {
              await sidebarToggle.click();
              await page.locator('html[data-desktop-sidebar="collapsed"]').waitFor();
              await page.waitForTimeout(250);
              const collapsedFile = file.replace(/\.png$/u, "-collapsed.png");
              await captureEvidence(page, collapsedFile);
              result.collapsed = unresolveLinks(await page.evaluate(measureNavigationPresentation));
              assertNavigationPresentation(result.collapsed, viewport, { reducedMotion });
              if (!baseline) await assertNavigationAccessibleNames(page, result.collapsed);
              assert.equal(await page.evaluate(measureOverflow), null, "Collapsed sidebar leaves the page inside the viewport");
              // The rail tooltip appears beside the current item on hover and is never focusable.
              const railCurrent = page.locator("#desktop-application-navigation a[aria-current='page']").first();
              if (await railCurrent.count() > 0) {
                await railCurrent.hover();
                result.collapsed.tooltip = await page.evaluate(() => {
                  const tip = document.querySelector("aside.app-desktop-sidebar > div.fixed[aria-hidden='true']");
                  return tip ? { text: tip.textContent, focusable: tip.tabIndex >= 0 } : null;
                });
                assert(result.collapsed.tooltip && !result.collapsed.tooltip.focusable, "The rail tooltip shows for the current item");
                await page.mouse.move(1, 1);
              }
              await accountMenu(result.collapsed, "collapsed-account");
              await page.getByRole("button", { name: "ขยายเมนู" }).click();
              await page.locator('html[data-desktop-sidebar="expanded"]').waitFor();
            }
            const pendingCase = navigationPendingExpectation(result, { liff: workspaceLiff });
            if (pendingCase) {
              // Hold the destination's requests so the established loading state stays on screen, then release them.
              let release;
              const held = new Promise((done) => { release = done; });
              const matcher = (url) => new URL(url).pathname === pendingCase.target;
              await page.route(matcher, async (route) => { await held; await route.continue().catch(() => undefined); });
              const scope = viewport.width >= 1024 ? page.locator("#desktop-application-navigation") : page.locator("nav[aria-label='เมนูหลักบนมือถือ']");
              // The pending announcement joins the link's accessible name, so keep a handle from before the click.
              const link = await scope.getByRole("link", { name: pendingCase.link, exact: true }).elementHandle();
              assert(link, `Pending case link not found: ${pendingCase.link}`);
              try {
                await link.click({ noWaitAfter: true });
                await page.locator(viewport.width >= 1024 ? "#desktop-application-navigation .sr-only:text-is('กำลังเปิดหน้า')" : "nav[aria-label='เมนูหลักบนมือถือ'] [aria-busy='true']").first().waitFor();
                const pendingFile = file.replace(/\.png$/u, "-pending.png");
                await captureEvidence(page, pendingFile);
                result.pending = await link.evaluate((element) => ({
                  spinner: Boolean(element.querySelector("svg.animate-spin, [class*='animate-spin']")),
                  announcement: element.querySelector(".sr-only:last-child, [role='status']")?.textContent ?? null,
                  images: [...element.querySelectorAll("img")].map((image) => new URL(image.src).pathname),
                  busy: Boolean(element.querySelector("[aria-busy='true']")),
                }));
                assert(result.pending.spinner, "Pending navigation shows the established spinner");
              } finally {
                release();
              }
              await page.waitForURL((url) => url.pathname === pendingCase.target);
              await page.unroute(matcher);
            }
          }
          if (navigationProfile && result.status === "ok") {
            assertNavigationPending(result.pending, result, { liff: workspaceLiff });
            if (!baseline) {
              assertDeclaredNavigationArtwork(result.navigation, result, pattern);
              if (result.collapsed) assertDeclaredNavigationArtwork(result.collapsed, result, `${pattern} collapsed`);
            }
          }
          if (headerProfile && result.status === "ok") {
            result.header = await page.evaluate(measureHeaderPresentation);
            assertHeaderPresentation(result.header, viewport);
            if (!baseline) assertDeclaredHeader(result.header, result);
            if (pattern === NETWORK_REPORTING_ROUTE) {
              result.reportingDestination = `${landing.pathname}${landing.search}`;
              assert.equal(result.reportingDestination, NETWORK_REPORTING_ROUTE, "Network reporting keeps its explicit scope");
              const breadcrumbs = page.getByRole("navigation", { name: "ลำดับหน้า" });
              if (viewport.width >= 1024) {
                result.reportingBreadcrumbs = await breadcrumbs.locator("li").evaluateAll((items) => items.map((item) => ({
                  label: item.querySelector("a, [aria-current='page']")?.textContent.trim() ?? null,
                  href: item.querySelector("a")?.getAttribute("href") ?? null,
                  current: item.querySelector("[aria-current='page']") !== null,
                })));
                assert.deepEqual(result.reportingBreadcrumbs, [
                  { label: "หน้าหลัก", href: "/app", current: false },
                  { label: "รายงานโรงพยาบาล", href: "/app/hospitals/reporting", current: false },
                  { label: "ลูกข่าย", href: null, current: true },
                ], "Network reporting keeps its desktop breadcrumb trail");
              } else {
                assert(!await breadcrumbs.isVisible(), "Desktop breadcrumbs stay hidden on mobile");
                result.reportingUp = await page.locator("[data-mobile-top-bar] [data-up-navigation]").getAttribute("href");
                assert.equal(result.reportingUp, "/app/hospitals/reporting", "Network reporting returns to Hospital reporting");
              }
            }
            const sidebarToggle = page.getByRole("button", { name: "ย่อเมนู" });
            if (HEADER_AUDIT_COLLAPSED_WIDTHS.includes(viewport.width) && await sidebarToggle.isVisible()) {
              await sidebarToggle.click();
              result.collapsedSidebarWidth = await waitForSidebar(page, "collapsed");
              const collapsedFile = file.replace(/\.png$/u, "-collapsed.png");
              await captureEvidence(page, collapsedFile);
              result.collapsed = await page.evaluate(measureHeaderPresentation);
              assertHeaderPresentation(result.collapsed, viewport);
              if (!baseline) assertDeclaredHeader(result.collapsed, result, `${pattern} collapsed`);
              assert.equal(await page.evaluate(measureOverflow), null, "Collapsed sidebar leaves the page inside the viewport");
              await page.getByRole("button", { name: "ขยายเมนู" }).click();
              await waitForSidebar(page, "expanded");
            }
          }
          if (homeOnly && result.status === "ok") {
            if (pattern === "/app/personal") {
              // DESIGN.md Person-Name Rule: the greeting's name wraps only between its parts, so every part (an
              // inline-block from PersonNameText) is laid out on exactly one line; "สุร|ชัย" would be two.
              const nameParts = await page.locator("#personal-home-heading").evaluate((heading) => [...heading.querySelectorAll("[data-person-name-part]")]
                .map((part) => {
                  const range = document.createRange();
                  range.selectNodeContents(part);
                  return { text: part.textContent, lines: new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size };
                }));
              assert(nameParts.length > 0, "The Personal Home greeting renders the person's name parts");
              for (const part of nameParts) assert.equal(part.lines, 1, `Name part "${part.text}" breaks inside the word`);
            }
            const homeLinks = page.locator("main section").filter({
              has: page.locator("h2:is(#personal-shortcuts-heading, #work-home-menu-heading, #work-home-tools-heading)"),
            }).locator("a:visible");
            result.homeLinks = (await homeLinks.evaluateAll((links) => links.map((link) => ({
              href: link.getAttribute("href"),
              text: link.innerText,
              group: link.closest("ul")?.parentElement?.querySelector(":scope > h3")?.textContent ?? null,
              touchHeight: link.getBoundingClientRect().height,
              touchWidth: link.getBoundingClientRect().width,
              artwork: link.querySelector("img")?.getAttribute("src") ?? null,
            })))).map(({ href, ...link }) => ({ href: unresolve(href), ...link }));
            for (const link of result.homeLinks) {
              assert(link.touchHeight >= 44 && link.touchWidth >= 44, `Home link is smaller than 44 by 44 px: ${link.href}`);
            }
            assert.equal(await homeLinks.evaluateAll((links) => links.flatMap((link) => [...link.querySelectorAll("img")])
              .filter((img) => !img.complete || img.naturalWidth !== 128 || img.alt !== "" || img.getAttribute("aria-hidden") !== "true").length), 0,
            "Every canonical image loads at its intrinsic size and is decorative");
            if (await homeLinks.count() > 0) {
              if (viewport.phone) {
                assert.equal(await homeLinks.first().evaluate((link) => getComputedStyle(link.closest("ul")).gridTemplateColumns.split(" ").length), 4);
              }
              assert(await homeLinks.evaluateAll((links) => links.every((link) => {
                const image = link.querySelector("img");
                if (!image) return true;
                const imageBox = image.getBoundingClientRect();
                const linkBox = link.getBoundingClientRect();
                const textBox = image.parentElement.nextElementSibling?.getBoundingClientRect()
                  ?? image.nextElementSibling?.getBoundingClientRect();
                return imageBox.width === imageBox.height && imageBox.left >= linkBox.left && imageBox.right <= linkBox.right &&
                  imageBox.top >= linkBox.top && imageBox.bottom <= linkBox.bottom &&
                  (!textBox || imageBox.right <= textBox.left || imageBox.bottom <= textBox.top);
              })), "Artwork stays inside each link and clear of its text");
              await homeLinks.first().focus();
              await page.keyboard.press("Shift+Tab");
              await page.keyboard.press("Tab");
              assert(await homeLinks.first().evaluate((link) =>
                document.activeElement === link && link.matches(":focus-visible") && getComputedStyle(link).boxShadow !== "none"),
              "The first Home link is tabbable and shows a visible focus ring");
              await homeLinks.first().blur();
            }
            const sidebarToggle = page.getByRole("button", { name: "ย่อเมนู" });
            if (viewport.width === 1440 && await sidebarToggle.isVisible()) {
              await sidebarToggle.click();
              result.collapsedSidebarWidth = await waitForSidebar(page, "collapsed");
              const collapsedFile = file.replace(/\.png$/u, "-collapsed.png");
              await captureEvidence(page, collapsedFile, true);
              assert.equal(await page.evaluate(measureOverflow), null, "Collapsed sidebar leaves Home inside the viewport");
              await page.getByRole("button", { name: "ขยายเมนู" }).click();
              await waitForSidebar(page, "expanded");
            }
          }
          if (viewport.phone || profileMode) {
            result.overflow = await page.evaluate(measureOverflow);
            const escapes = await page.evaluate(measureContainment, profileMode ? "main" : undefined);
            const allowed = knownOverflow.has(`${viewport.name} ${pattern}`);
            if (escapes.length > 0) {
              const detail = escapes.map(({ tag, id, classPrefix, text, scroller }) =>
                `${tag}${id ? `#${id}` : ""} class="${classPrefix ?? ""}" text="${text ?? ""}" escapes ${scroller.tag} class="${scroller.classPrefix ?? ""}"`,
              ).join(" | ");
              result.detail = [result.detail, detail].filter(Boolean).join(" | ");
            }
            if (result.status !== "error") {
              if (result.overflow && !allowed) result.status = "overflow";
              else if (escapes.length > 0) result.status = "escape";
              else if (allowed) result.status = result.overflow ? "known-overflow" : "stale-allowlist";
            }
          }
          if (searchProfile && result.status === "ok") {
            if (!baseline) await assertSearchDirectoryLayout(page);
            const sidebar = page.getByRole("button", { name: "ย่อเมนู" });
            if (viewport.width >= 1024 && await sidebar.isVisible()) {
              await sidebar.click();
              const width = await waitForSidebar(page, "collapsed");
              assert.equal(await page.evaluate(measureOverflow), null, "Collapsed sidebar leaves the page inside the viewport");
              if (!baseline) await assertSearchDirectoryLayout(page);
              result.collapsed = { width };
              await captureEvidence(page, file.replace(/\.png$/u, "-collapsed.png"), true);
              await page.getByRole("button", { name: "ขยายเมนู" }).click();
              await waitForSidebar(page, "expanded");
            }
          }
          if (!baseline && result.status === "ok" && pattern === "/app/patients"
            && (viewport.width === 390 || (searchProfile && viewport.width === 1280))) {
            if (role === "OWNER" && (searchProfile || !profileMode)) {
              await exercisePatientDirectorySearch(page, async (state) => {
                assert.equal(await page.evaluate(measureOverflow), null, `Search directory state fits: ${state}`);
                await captureEvidence(page, file.replace(/\.png$/u, `-${state}.png`), true);
              });
            }
            if (searchProfile && role === "NETWORK_OWNER") await exerciseNetworkDirectoryScope(page);
          }
          if (!baseline && role === "PATIENT" && pattern === DEVICES_ROUTE && result.status === "ok"
            && (devicesProfile || (!profileMode && [390, 1280].includes(viewport.width)))) {
            const account = fixture.accounts.find((candidate) => candidate.role === role);
            const { id: userId } = await database.user.findFirstOrThrow({ where: { authSubject: account.authSubject }, select: { id: true } });
            await exerciseAccountDevices(page, {
              database, userId, stepTimeout,
              setProviderLogoutStatus: (status) => { providerLogoutStatus = status; },
              holdNextProviderLogout,
              capture: async (state, fullPage = true) => {
                assert.equal(await page.evaluate(measureOverflow), null, `Device management state fits: ${state}`);
                await captureEvidence(page, file.replace(/\.png$/u, `-${state}.png`), fullPage);
              },
            });
            // The transport is the same at every width, so one phone and one desktop width are enough.
            if ([390, 1280, 1440].includes(viewport.width)) {
              const second = fixture.accounts.find((candidate) => candidate.role === "CAREGIVER");
              const secondUser = await database.user.findFirstOrThrow({ where: { authSubject: second.authSubject }, select: { id: true } });
              await exerciseStaleDeviceConfirmation(browser, {
                base, password, database, stepTimeout,
                contextOptions: { viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.phone, hasTouch: viewport.phone },
                first: { ...account, userId }, second: { ...second, userId: secondUser.id },
                // A new sign-in gets a new provider session_id; earlier tokens stay valid.
                renewProviderSession: (candidate) => syntheticSession(authUrl, candidate),
                capture: async (tab, state) => {
                  assert.equal(await tab.evaluate(measureOverflow), null, `Device management state fits: ${state}`);
                  await captureEvidence(tab, file.replace(/\.png$/u, `-${state}.png`), true);
                },
              });
            }
          }
          if (!baseline && !profileMode && role === "ADMIN" && pattern === "/app/admin/legal" && result.status === "ok") {
            stage = "legal management from the authenticated shell";
            await page.goto(`${base}/app`, { waitUntil: "networkidle" });
            if (viewport.phone) {
              await page.locator('nav[aria-label="เมนูหลักบนมือถือ"] a[href="/app/more"]').click();
              await page.waitForURL(`${base}/app/more`);
            }
            const menu = page.locator(viewport.phone ? 'nav[aria-label="เมนูเพิ่มเติม"]' : "aside");
            const link = menu.getByRole("link", { name: "จัดการข้อกำหนดและนโยบาย", exact: true });
            const label = link.getByText("จัดการข้อกำหนดและนโยบาย", { exact: true });
            await label.waitFor();
            await page.evaluate(() => document.fonts.ready);
            assert.ok(await label.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight
              && el.getBoundingClientRect().right <= window.innerWidth), "Thai legal menu label fits without clipping");
            await link.click();
            await page.waitForURL(`${base}${requested}`);
            const version = resolveRoute("/app/admin/legal/[terms-id]");
            const versionLink = page.locator(`#application-main-content a[href="${version}"]`);
            await versionLink.waitFor();
            if (!viewport.phone) assert.equal(await link.getAttribute("aria-current"), "page");
            await versionLink.click();
            await page.waitForURL(`${base}${version}`);
            const back = viewport.phone
              ? page.getByRole("link", { name: "ย้อนกลับ", exact: true })
              : page.locator('nav[aria-label="ลำดับหน้า"] a[href="/app/admin/legal"]');
            await back.waitFor();
            if (!viewport.phone) assert.equal(await link.getAttribute("aria-current"), "page");
            await back.click();
            await page.waitForURL(`${base}${requested}`);
            await versionLink.waitFor();
          }
          if (homeOnly && viewport.width === 390 && pattern === "/app" && ["PATIENT_MEMBER", "PATIENT_OSM"].includes(role)) {
            await page.getByRole("link", { name: "ไปพื้นที่ส่วนตัว", exact: true }).click();
            await page.waitForURL((url) => url.pathname === "/app/personal");
          }
        } catch (error) {
          result.status = "error";
          const message = error instanceof Error ? error.message.split("\n")[0] : String(error);
          const events = liffEvents.slice(firstEvent).map(({ kind }) => kind);
          result.detail = workspaceLiff ? `${stage}: ${message}; SDK events: ${events.join(", ") || "none"}` : message;
          if (workspaceLiff) console.error(`[audit] ${result.detail}\n${output.slice(-3000)}`);
        }
        results.push(result);
        console.log(`${result.status.padEnd(15)} ${viewport.name.padEnd(9)} ${role.padEnd(8)} ${pattern}${result.detail ? `  (${result.detail})` : ""}`);
        if (workspaceLiff && results.length === 1 && result.status === "error") {
          throw new Error(`First mocked LIFF case did not complete: ${result.detail}`);
        }
      }
      await context.close();
    }
  }
  // Last: it creates caregiver invitations, which no other route may see.
  for (const viewport of profileMode ? [] : VIEWPORTS.filter(({ name }) => CREDENTIAL_HANDOFF_VIEWPORTS.includes(name))) {
    const contextOptions = { viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.phone, hasTouch: viewport.phone };
    const runStep = async (role, route, options, exercise) => {
      const result = { viewport: viewport.name, role, route, status: "ok", overflow: null, detail: null };
      const context = await browser.newContext(options);
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(stepTimeout);
        await exercise(page, result);
      } catch (error) {
        result.status = "error";
        result.detail = error instanceof Error ? error.message : String(error);
      } finally {
        await context.close();
      }
      results.push(result);
      console.log(`${result.status.padEnd(15)} ${viewport.name.padEnd(9)} ${role.padEnd(8)} ${route}${result.detail ? `  (${result.detail})` : ""}`);
    };
    let fragment = null;
    await runStep("PATIENT", CREDENTIAL_HANDOFF_ROUTE, { ...contextOptions, storageState: states.PATIENT }, async (page) => {
      fragment = await exerciseCredentialHandoffBack(page, { base });
    });
    if (fragment === null) continue;
    await runStep("PUBLIC", NEW_ACCOUNT_ROUTE, contextOptions, async (page, result) => {
      await openNewAccountInvitation(page, { base, fragment });
      await captureEvidence(page, resolve(artifacts, viewport.name, "public", NEW_ACCOUNT_SCREENSHOT), true);
      if (!viewport.phone) return;
      result.overflow = await page.evaluate(measureOverflow);
      if (result.overflow) result.status = "overflow";
    });
  }
  if (!baseline && results.every(({ status }) => status === "ok")) {
    const captured = (cases) => desktopOnly ? cases.filter(({ viewport }) => isDesktopRecheckWidth(viewport)) : cases;
    if (homeOnly) validateCurrentHomeAudit(results, captured(expectedHomeAuditCases()));
    if (headerProfile) validateCurrentHeaderAudit(results, captured(expectedHeaderAuditCases({ liff: workspaceLiff })));
    if (navigationProfile) validateCurrentNavigationAudit(results, { liff: workspaceLiff });
  }
  if (compareWith) await composeEvidenceComparisons(compareWith, artifacts, comparisonNames(results), written);
  }
} catch (error) {
  run = { failed: true, error };
}
// Each step is attempted even if an earlier one fails; the run's own failure stays the reported error.
settleRun(run, await runCleanupSteps([
  ["close browser", () => browser?.close()],
  ["stop Next server", () => stopNext(server)],
  ["close synthetic provider", () => new Promise((done, reject) => {
    provider.closeAllConnections();
    if (!provider.listening) return done();
    provider.close((error) => (error ? reject(error) : done()));
  })],
  ["disconnect fixture Prisma", () => fixturePrisma?.$disconnect()],
  ["disconnect audit Prisma", () => database.$disconnect()],
  ["remove disposable copy", () => {
    if (!temporary || !inside(resolve(tmpdir()), resolve(temporary))) return;
    // Windows keeps the dev server's files locked for a moment after it exits.
    rmSync(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }],
  ["write audit summary", async () => {
    if (tutorial || (managedOutput && !prepared)) return;
    const summary = `${JSON.stringify(results, null, 2)}\n`;
    if (managedOutput) {
      await writeEvidenceFile(artifacts, "summary.json", () => summary, written);
      return;
    }
    mkdirSync(artifacts, { recursive: true });
    writeFileSync(resolve(artifacts, "summary.json"), summary, "utf8");
  }],
  ["write evidence output manifest", () => { if (prepared) writeOutputManifest(artifacts, written); }],
]), tutorial ? () => { tutorial.trace.cleanup = true; } : undefined);

if (tutorial) return;
const count = (status) => results.filter((result) => result.status === status).length;
console.log(`\nMobile layout audit (${production ? "production" : "development"}): ${results.length} route and viewport results in ${relative(root, artifacts)}`);
console.log(`ok ${count("ok")} · known overflow ${count("known-overflow")} · new overflow ${count("overflow")} · escape ${count("escape")} · stale allowlist ${count("stale-allowlist")} · errors ${count("error")}`);
for (const result of results.filter(({ overflow }) => overflow)) {
  console.log(`\n${result.viewport} ${result.role} ${result.route}: scrollWidth ${result.overflow.scrollWidth} > ${result.overflow.innerWidth}${result.status === "known-overflow" ? " (allowlisted)" : ""}`);
  for (const element of result.overflow.elements) {
    console.log(`  <${element.tag}${element.id ? `#${element.id}` : ""}> right=${element.right} class="${element.classPrefix ?? ""}" text="${element.text ?? ""}"`);
  }
}
const failed = results.filter(({ status }) => ["overflow", "escape", "stale-allowlist", "error"].includes(status));
if (failed.length > 0 && !reportOnly) {
  console.error(`\nMobile layout audit failed: ${failed.length} route/viewport result(s) need attention (see above). Use --report-only to only collect.`);
  process.exitCode = 1;
}
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await runBrowserHarness();
