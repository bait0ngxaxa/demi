// Mobile layout audit (docs/engineering/MOBILE_LAYOUT_AUDIT.md): real Next routes, protected layout, Supabase SSR
// cookies, the real /login server action, PostgreSQL and Chromium. Only the Supabase Auth responses are synthetic.
// For each route x viewport it saves a full-page screenshot for human before/after review and, on phone viewports,
// fails on horizontal overflow that scripts/mobile-layout-known-overflow.json does not list (or lists but no longer
// sees) or on absolute descendants that escape a horizontal scroller. Screenshots are not compared pixel by pixel.
// Requires the disposable DB (test:db:up + prisma:migrate:test) and Playwright installed outside the repo.
// The fixture resets the disposable DB exactly like the integration global setup.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

import { assertDisposableIntegrationDatabase, assertDisposableIntegrationEnvironment, readCommittedIntegrationEnvironment } from "./integration-environment.mjs";
import { measureContainment } from "./mobile-layout-containment.mjs";
import { EXPECTED_REDIRECTS, PLACEHOLDERS, ROLES, ROUTES as ROUTE_LIST } from "./mobile-layout-routes.mjs";

const root = resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);
const production = process.argv.includes("--production");
const reportOnly = process.argv.includes("--report-only");
const homeOnly = process.argv.includes("--home");
// Phase VI.6: open each Home through the Workspace LIFF entry with the mocked SDK (tests/fixtures/workspace-liff-sdk.mjs,
// aliased only in the disposable copy) instead of a direct document request. Compare with an ordinary --home run.
const workspaceLiff = process.argv.includes("--liff");
assert(!workspaceLiff || homeOnly, "--liff is only supported with --home");
const WORKSPACE_LIFF_ID = "1000000001-Workspace";
const allowlistPath = resolve(root, "scripts/mobile-layout-known-overflow.json");
const artifacts = resolve(root, homeOnly ? (workspaceLiff ? ".artifacts/home-visual-identity-liff" : ".artifacts/home-visual-identity") : ".artifacts/mobile-layout");

const VIEWPORTS = [
  { name: "360x740", width: 360, height: 740, phone: true },
  { name: "390x844", width: 390, height: 844, phone: true },
  { name: "1280x800", width: 1280, height: 800, phone: false },
];
/** Route paths by role, in run order (scripts/mobile-layout-routes.mjs). */
const ROUTES = homeOnly ? {
  PATIENT: ["/app/personal"], OSM: ["/app"], MEMBER: ["/app"], OWNER: ["/app"], NETWORK_OWNER: ["/app"], ADMIN: ["/app"],
  PATIENT_ADMIN: ["/app", "/app/personal"], PATIENT_MEMBER: ["/app", "/app/personal"],
  PATIENT_OSM: ["/app", "/app/personal"], RESTRICTED_MEMBER: ["/app"],
} : Object.fromEntries(ROLES.map((role) => [role, ROUTE_LIST.filter((route) => route.role === role).map(({ path }) => path)]));
const homeViewports = [320, 360, 390, 430, 1024, 1440, 1920].map((width) => ({
  name: String(width), width, height: width < 1024 ? 844 : 1000, phone: width < 1024,
}));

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
/** providerLoginAlias -> synthetic Supabase session; access token -> user. */
const sessionsByAlias = new Map();
const usersByToken = new Map();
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
  }
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "x-supabase-api-version": "2024-01-01" });
  response.end(JSON.stringify(body));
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
try {
  await assertDisposableIntegrationDatabase(database);
  const providerPort = await listen(provider);
  const authUrl = `http://127.0.0.1:${providerPort}`;
  const publicSupabase = { NEXT_PUBLIC_SUPABASE_URL: authUrl, NEXT_PUBLIC_SUPABASE_ANON_KEY: "sb_publishable_mobile_layout" };

  // Seed through the application services in this process, against the same disposable target only.
  Object.assign(process.env, environment, publicSupabase, { IDENTITY_HASH_SECRET: secret });
  const { createJiti } = require("jiti");
  const jiti = createJiti(import.meta.url, {
    alias: { "@": resolve(root, "src"), "server-only": resolve(root, "node_modules/server-only/empty.js") },
    interopDefault: true,
  });
  const resetDisposableDatabase = await jiti.import(resolve(root, "tests/integration/database-isolation.global-setup.ts"), { default: true });
  await resetDisposableDatabase();
  const { seedMobileLayoutFixture } = await jiti.import(resolve(root, "tests/mobile-layout/mobile-layout-fixture.ts"));
  fixturePrisma = (await jiti.import(resolve(root, "src/lib/db/prisma.ts"))).getPrisma();
  const fixture = await seedMobileLayoutFixture({ homeOnly });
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
    IDENTITY_HASH_SECRET: secret, SUPABASE_SERVICE_ROLE_KEY: "sb_secret_mobile_layout", SUPABASE_PATIENT_EVIDENCE_BUCKET: "patient-evidence",
    DEMI_HOSPITAL_REPORTING_CURSOR_SECRET: randomBytes(32).toString("base64url"), DEMI_LINE_PUBLIC_ORIGIN: "https://demi.example.org",
    ...(workspaceLiff ? { DEMI_LINE_LOGIN_CHANNEL_ID: "1000000001", NEXT_PUBLIC_DEMI_LINE_LIFF_ID: "1000000001-Account", NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID: WORKSPACE_LIFF_ID } : {}) };
  if (production) {
    const build = spawnSync(process.execPath, [nextBin, "build"], { cwd: temporary, windowsHide: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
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
    if (server.exitCode !== null || Date.now() > deadline) throw new Error(`Isolated Next startup failed: ${output.slice(-2000)}`);
    await new Promise((done) => setTimeout(done, 200));
  }
  browser = await chromium.launch({ headless: true, args: production ? [`--host-resolver-rules=MAP ${publicHost}:80 127.0.0.1:${port}, EXCLUDE localhost`] : [],
    ...(process.env.DEMI_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEMI_CHROMIUM_EXECUTABLE } : {}) });

  async function signIn(account) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.setDefaultTimeout(120000);
    try {
      await page.goto(`${base}/login`);
      await page.locator("#nationalId").fill(account.identity);
      await page.locator("#password").fill(password);
      await page.locator('button[type="submit"]').click();
      await page.waitForURL((url) => url.pathname.startsWith("/app"));
      return await context.storageState();
    } finally {
      await context.close();
    }
  }

  const states = { PUBLIC: undefined };
  for (const account of fixture.accounts) {
    assert(!(account.role in states), `Two fixture accounts share the role key ${account.role}`);
    states[account.role] = !homeOnly || account.role in ROUTES ? await signIn(account) : undefined;
  }
  const expectedRoles = [...new Set([...ROLES, ...Object.keys(ROUTES)])];
  assert.deepEqual(Object.keys(states).sort(), expectedRoles.sort(), "Every audited role needs exactly one fixture account (PUBLIC needs none)");
  const knownOverflow = new Set(allowlist.map(({ viewport, route }) => `${viewport} ${route}`));
  for (const viewport of homeOnly ? homeViewports : VIEWPORTS) {
    for (const [role, patterns] of Object.entries(ROUTES)) {
      const context = await browser.newContext({
        ...(states[role] ? { storageState: states[role] } : {}),
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: viewport.phone && !homeOnly ? 3 : 1,
        isMobile: viewport.phone,
        hasTouch: viewport.phone,
      });
      const liffEvents = [];
      if (workspaceLiff) {
        await context.exposeBinding("__liffEvent", (_source, kind, path, id) => { liffEvents.push({ kind, path, id }); });
        await context.route("**/__line_sdk/**", (route) => route.fulfill({ status: 200, body: "{}" }));
      }
      const page = await context.newPage();
      page.setDefaultTimeout(120000);
      for (const pattern of patterns) {
        const result = { viewport: viewport.name, role, route: pattern, status: "ok", overflow: null, detail: null };
        try {
          const requested = resolveRoute(pattern);
          const firstEvent = liffEvents.length;
          // A LIFF launch is a primary redirect to the Endpoint `/` with `liff.state`; the mocked SDK then performs the
          // secondary redirect and the destination document initializes before its protected RSC request.
          const response = workspaceLiff
            ? await page.goto(`${base}/?liff.state=${encodeURIComponent(requested)}`)
            : await page.goto(`${base}${requested}`, { waitUntil: "networkidle" });
          if (workspaceLiff) {
            await page.waitForURL((url) => url.pathname === requested.split("?")[0] && url.searchParams.get("liff.hback") === "2");
            await page.waitForLoadState("networkidle");
          }
          if (homeOnly && response?.ok()) {
            await page.locator(pattern === "/app/personal" ? "#personal-home-heading" : "#work-home-heading").waitFor();
          }
          if (workspaceLiff) {
            const events = liffEvents.slice(firstEvent);
            const resolved = events.find(({ kind, path }) => kind === "init:resolved" && path.startsWith(`${requested}?`));
            assert(events.some(({ kind, id }) => kind === "sdk:secondary" && id === WORKSPACE_LIFF_ID), "The SDK did not perform the Workspace secondary redirect");
            assert(resolved?.id === WORKSPACE_LIFF_ID, "The destination document did not initialize the Workspace LIFF");
            result.transport = "workspace-liff";
          }
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          const landed = new URL(page.url()).pathname;
          if (!response || response.status() >= 400) {
            result.status = "error";
            result.detail = `HTTP ${response?.status() ?? "no response"}`;
            // The isolated server's recent output names the failing module; it holds fixture data only.
            console.error(output.slice(-3000));
          } else if (landed !== resolveRoute(EXPECTED_REDIRECTS[pattern] ?? pattern)) {
            result.status = "error";
            result.detail = `redirected to ${unresolve(landed)}`;
          }
          const file = resolve(artifacts, viewport.name, role.toLowerCase(), `${slug(pattern)}.png`);
          mkdirSync(dirname(file), { recursive: true });
          await page.screenshot({ path: file, fullPage: true });
          if (homeOnly && result.status === "ok") {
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
              await page.locator('html[data-desktop-sidebar="collapsed"]').waitFor();
              await page.screenshot({ path: file.replace(/\.png$/u, "-collapsed.png"), fullPage: true });
              assert.equal(await page.evaluate(measureOverflow), null, "Collapsed sidebar leaves Home inside the viewport");
              await page.getByRole("button", { name: "ขยายเมนู" }).click();
            }
          }
          if (viewport.phone || homeOnly) {
            result.overflow = await page.evaluate(measureOverflow);
            const escapes = await page.evaluate(measureContainment, homeOnly ? "main" : undefined);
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
          if (homeOnly && viewport.width === 390 && pattern === "/app" && ["PATIENT_MEMBER", "PATIENT_OSM"].includes(role)) {
            await page.getByRole("link", { name: "ไปพื้นที่ส่วนตัว", exact: true }).click();
            await page.waitForURL((url) => url.pathname === "/app/personal");
          }
        } catch (error) {
          result.status = "error";
          result.detail = error instanceof Error ? error.message.split("\n")[0] : String(error);
        }
        results.push(result);
        console.log(`${result.status.padEnd(15)} ${viewport.name.padEnd(9)} ${role.padEnd(8)} ${pattern}${result.detail ? `  (${result.detail})` : ""}`);
      }
      await context.close();
    }
  }
} finally {
  if (browser) await browser.close();
  if (server && server.exitCode === null) {
    server.kill();
    await Promise.race([new Promise((done) => server.once("exit", done)), new Promise((done) => setTimeout(done, 5000))]);
  }
  provider.closeAllConnections();
  await new Promise((done) => provider.close(done));
  if (fixturePrisma) await fixturePrisma.$disconnect();
  await database.$disconnect();
  if (temporary && inside(resolve(tmpdir()), resolve(temporary))) {
    try {
      // Windows keeps the dev server's files locked for a moment after it exits.
      rmSync(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    } catch (error) {
      console.warn(`Could not remove the disposable copy ${temporary}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

mkdirSync(artifacts, { recursive: true });
writeFileSync(resolve(artifacts, "summary.json"), `${JSON.stringify(results, null, 2)}\n`, "utf8");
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
