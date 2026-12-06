import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LINE_WEB_NAVIGATION_PATHS } from "../domain/line-navigation-intents";
import { LINE_RICH_MENU_BY_KEY, LINE_RICH_MENU_CATALOG, LINE_WORKSPACE_SWITCH_MARKER } from "../rich-menu/catalog";
import { getLineMenuLayout } from "../rich-menu/layout";
import { createLineRichMenuPayload, LineMessagingClient } from "./line-messaging-client";

describe("DEMI LINE Messaging API boundary", () => {
  beforeEach(() => {
    vi.stubEnv("DEMI_LINE_MESSAGING_CHANNEL_SECRET", "dedicated-demi-line-messaging-secret");
    vi.stubEnv("DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN", "dedicated-demi-line-access-token");
    vi.stubEnv("DEMI_LINE_MESSAGING_BOT_USER_ID", `U${"a".repeat(32)}`);
    vi.stubEnv("DEMI_LINE_LOGIN_CHANNEL_ID", "1234567890");
    vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "https://demi.example.org");
    vi.stubEnv("NEXT_PUBLIC_DEMI_LINE_LIFF_ID", "1234567890-AbCdEfGh");
    vi.stubEnv("IDENTITY_HASH_SECRET", "line-test-identity-hash-secret-at-least-32");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("matches the complete pre-artwork catalog, layout and provider payload", () => {
    vi.stubEnv("NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID", "1234567890-WorkSpace");
    const contract = LINE_RICH_MENU_CATALOG.map((menu) => ({
      menu,
      layout: getLineMenuLayout(menu),
      payload: createLineRichMenuPayload(menu),
    }));
    // Captured from a59ec1dd before renderer integration with the same synthetic LIFF configuration.
    expect(createHash("sha256").update(JSON.stringify(contract)).digest("hex"))
      .toBe("74cf6929083d6febf38f357de53f2a4e78143b586bca43c8ef66a878d7b7144f");
  });

  it("routes every operational Rich Menu URI through the Workspace LIFF and keeps LINE-native and Account actions", () => {
    vi.stubEnv("NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID", "1234567890-WorkSpace");
    let operationalUris = 0;
    for (const menu of LINE_RICH_MENU_CATALOG) {
      const payload = createLineRichMenuPayload(menu);
      for (const [index, catalogAction] of menu.actions.entries()) {
        const action = payload.areas[index]?.action;
        if (catalogAction.type !== "uri") {
          expect(action?.type, `${menu.key} action ${index}`).toBe(catalogAction.type);
          continue;
        }
        if (action?.type !== "uri") throw new Error(`${menu.key} action ${index} lost its URI type`);
        if (catalogAction.intent === "LINK_ACCOUNT" || catalogAction.intent === "MANAGE_ACCOUNT") {
          expect(action.uri, `${menu.key} ${catalogAction.intent}`).toBe("https://liff.line.me/1234567890-AbCdEfGh");
          continue;
        }
        operationalUris += 1;
        expect(action.uri, `${menu.key} ${catalogAction.intent}`).toBe(
          `https://liff.line.me/1234567890-WorkSpace${LINE_WEB_NAVIGATION_PATHS[catalogAction.intent]}`,
        );
        expect(action.uri).not.toContain("demi.example.org");
      }
    }
    expect(operationalUris).toBeGreaterThan(0);
  });

  it("changes the provider payload when Workspace LIFF routing changes, so reconciliation sees the revision", () => {
    const menu = LINE_RICH_MENU_BY_KEY.get("PATIENT_DIRECT");
    if (!menu) throw new Error("Expected the Patient menu");
    const web = JSON.stringify(createLineRichMenuPayload(menu));
    vi.stubEnv("NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID", "1234567890-WorkSpace");
    const workspace = JSON.stringify(createLineRichMenuPayload(menu));
    expect(workspace).not.toBe(web);
    expect(web).toContain("https://demi.example.org/app/personal/wellness");
    expect(workspace).toContain("https://liff.line.me/1234567890-WorkSpace/app/personal/wellness");
  });

  it("builds stable switch aliases and the static Option C marker", () => {
    const chooser = LINE_RICH_MENU_BY_KEY.get("CHOOSER_PATIENT_OSM");
    if (!chooser) throw new Error("Expected the two-role chooser");
    const payload = createLineRichMenuPayload(chooser);
    const switches = payload.areas.map(({ action }) => action).filter((action) => action.type === "richmenuswitch");
    expect(switches).toEqual([
      { type: "richmenuswitch", label: "ข้อมูลของฉัน", richMenuAliasId: "d17j1_p_po", data: LINE_WORKSPACE_SWITCH_MARKER },
      { type: "richmenuswitch", label: "งาน อสม.", richMenuAliasId: "d17j1_o_po", data: LINE_WORKSPACE_SWITCH_MARKER },
    ]);
    expect(payload.size).toEqual({ width: 2500, height: 1686 });
    expect(payload.selected).toBe(true);
  });

  it("constructs one correctly mapped, non-overlapping LINE area per original action", () => {
    for (const menu of LINE_RICH_MENU_CATALOG) {
      const payload = createLineRichMenuPayload(menu);
      expect(payload.areas, menu.key).toHaveLength(menu.actions.length);
      expect(payload.areas.map(({ action }) => action.label), menu.key).toEqual(menu.actions.map(({ label }) => label));

      const roleSet = menu.key.startsWith("CHOOSER_")
        ? menu.key.slice("CHOOSER_".length).split("_")
        : menu.key.split("_").slice(1);
      for (const [index, catalogAction] of menu.actions.entries()) {
        const area = payload.areas[index];
        if (!area) throw new Error(`Missing constructed LINE area ${index} for ${menu.key}`);
        const action = area.action;
        expect(action.type, `${menu.key} action ${index}`).toBe(catalogAction.type);
        expect(action.label, `${menu.key} action ${index}`).toBe(catalogAction.label);

        if (catalogAction.type === "message") {
          expect(action).toEqual({ type: "message", label: catalogAction.label, text: catalogAction.text });
        } else if (catalogAction.type === "richmenuswitch") {
          const targetKey = roleSet.length === 1
            ? `${catalogAction.role}_DIRECT`
            : `${catalogAction.role}_${roleSet.join("_")}`;
          const target = LINE_RICH_MENU_BY_KEY.get(targetKey);
          if (!target) throw new Error(`Missing workspace target ${targetKey}`);
          expect(action).toEqual({
            type: "richmenuswitch",
            label: catalogAction.label,
            richMenuAliasId: target.alias,
            data: LINE_WORKSPACE_SWITCH_MARKER,
          });
        } else if (catalogAction.intent === "MANAGE_ACCOUNT") {
          expect(action).toEqual({
            type: "uri",
            label: catalogAction.label,
            uri: "https://liff.line.me/1234567890-AbCdEfGh",
          });
          expect(area.bounds).toEqual({ x: 80, y: 1366, width: 2340, height: 320 });
        } else if (catalogAction.intent === "LINK_ACCOUNT") {
          expect(action).toEqual({
            type: "uri",
            label: catalogAction.label,
            uri: "https://liff.line.me/1234567890-AbCdEfGh",
          });
        }

        const { x, y, width, height } = area.bounds;
        expect(x).toBeGreaterThanOrEqual(0);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(width).toBeGreaterThan(0);
        expect(height).toBeGreaterThan(0);
        expect(x + width).toBeLessThanOrEqual(2500);
        expect(y + height).toBeLessThanOrEqual(1686);
        for (const previous of payload.areas.slice(0, index)) {
          const overlaps = x < previous.bounds.x + previous.bounds.width &&
            x + width > previous.bounds.x &&
            y < previous.bounds.y + previous.bounds.height &&
            y + height > previous.bounds.y;
          expect(overlaps, `${menu.key} area ${index} overlaps an earlier LINE area`).toBe(false);
        }
      }
    }

    const unlinked = LINE_RICH_MENU_BY_KEY.get("UNLINKED");
    const ineligible = LINE_RICH_MENU_BY_KEY.get("LINKED_INELIGIBLE");
    if (!unlinked || !ineligible) throw new Error("Expected both special account variants");
    expect(createLineRichMenuPayload(unlinked).areas).toHaveLength(1);
    const ineligiblePayload = createLineRichMenuPayload(ineligible);
    expect(ineligiblePayload.areas).toHaveLength(1);
    expect(ineligiblePayload.areas[0]?.action).toMatchObject({ type: "uri", label: "จัดการบัญชี" });
    expect(ineligiblePayload.areas[0]?.bounds).toEqual({ x: 80, y: 1366, width: 2340, height: 320 });
  });

  it.each(["PATIENT_DIRECT", "PATIENT_PATIENT_OSM", "PATIENT_PATIENT_HOSPITAL", "PATIENT_PATIENT_OSM_HOSPITAL"])(
    "projects the Patient appointment action in %s as a native message action that sends exactly ตรวจสอบนัดหมาย",
    (key) => {
      const patientMenu = LINE_RICH_MENU_BY_KEY.get(key);
      if (!patientMenu) throw new Error("Expected the Patient presentation menu");

      const payload = createLineRichMenuPayload(patientMenu);
      const actions = payload.areas.map(({ action }) => action);

      expect(actions[0]).toStrictEqual({ type: "message", label: "ตรวจสอบนัดหมาย", text: "ตรวจสอบนัดหมาย" });
      expect(actions.filter((action) => action.type === "message")).toHaveLength(1);
      expect(JSON.stringify(payload)).not.toMatch(/"postback"|DEMI_LINE_PATIENT_NEXT_APPOINTMENT_V1|displayText/u);
    },
  );

  it("projects Patient quick links as fixed ordinary-web URIs and keeps account management on LIFF", () => {
    const patientMenu = LINE_RICH_MENU_BY_KEY.get("PATIENT_PATIENT_OSM_HOSPITAL");
    if (!patientMenu) throw new Error("Expected the Patient multi-role menu");

    const actions = createLineRichMenuPayload(patientMenu).areas.map(({ action }) => action);

    expect(actions).toEqual([
      { type: "message", label: "ตรวจสอบนัดหมาย", text: "ตรวจสอบนัดหมาย" },
      { type: "uri", label: "นัดหมายทั้งหมด", uri: "https://demi.example.org/app/personal/appointments" },
      { type: "uri", label: "บันทึกสุขภาพ", uri: "https://demi.example.org/app/personal/wellness" },
      { type: "uri", label: "ยาของฉัน", uri: "https://demi.example.org/app/personal/medications" },
      { type: "uri", label: "บริการ", uri: "https://demi.example.org/app/personal/care" },
      { type: "uri", label: "เพิ่มเติม", uri: "https://demi.example.org/app/personal" },
      { type: "richmenuswitch", label: "งาน อสม.", richMenuAliasId: "d17j1_o_poh", data: LINE_WORKSPACE_SWITCH_MARKER },
      { type: "richmenuswitch", label: "งานโรงพยาบาล", richMenuAliasId: "d17j1_h_poh", data: LINE_WORKSPACE_SWITCH_MARKER },
      { type: "uri", label: "จัดการบัญชี", uri: "https://liff.line.me/1234567890-AbCdEfGh" },
    ]);
  });

  // ADR-0019 rev. OSM-SCREENING-IN-ROUND1 (2026-11-20): three primary care actions and no patient import entry.
  it("projects OSM work entry as safe directories without an OWNER-only import action", () => {
    const osmMenu = LINE_RICH_MENU_BY_KEY.get("OSM_PATIENT_OSM_HOSPITAL");
    if (!osmMenu) throw new Error("Expected the OSM multi-role menu");

    const actions = createLineRichMenuPayload(osmMenu).areas.map(({ action }) => action);

    expect(actions).toEqual([
      { type: "uri", label: "ผู้ป่วยที่ดูแล", uri: "https://demi.example.org/app/patients/assigned" },
      { type: "uri", label: "จัดบริการ", uri: "https://demi.example.org/app/services" },
      { type: "uri", label: "งานทั้งหมด", uri: "https://demi.example.org/app" },
      { type: "richmenuswitch", label: "ข้อมูลของฉัน", richMenuAliasId: "d17j1_p_poh", data: LINE_WORKSPACE_SWITCH_MARKER },
      { type: "richmenuswitch", label: "งานโรงพยาบาล", richMenuAliasId: "d17j1_h_poh", data: LINE_WORKSPACE_SWITCH_MARKER },
      { type: "uri", label: "จัดการบัญชี", uri: "https://liff.line.me/1234567890-AbCdEfGh" },
    ]);
  });

  it("uses the authenticated Messaging API and requires GET read-back after unlink", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    const client = new LineMessagingClient(fetcher);
    const userId = `U${"c".repeat(32)}`;
    await client.unlinkUserMenu(userId);
    await expect(client.getUserMenu(userId)).resolves.toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0]?.[0]).toBe(`https://api.line.me/v2/bot/user/${userId}/richmenu`);
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ method: "DELETE", cache: "no-store" });
    expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).get("authorization")).toBe("Bearer dedicated-demi-line-access-token");
    expect(fetcher.mock.calls[1]?.[0]).toBe(`https://api.line.me/v2/bot/user/${userId}/richmenu`);
  });

  it("sends exactly one authenticated text Reply request", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 200 }));
    const client = new LineMessagingClient(fetcher);

    await client.replyText("transient-reply-token", "นัดหมายถัดไปของคุณ");

    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]?.[0]).toBe("https://api.line.me/v2/bot/message/reply");
    const request = fetcher.mock.calls[0]?.[1];
    expect(request).toMatchObject({ method: "POST", cache: "no-store" });
    const headers = new Headers(request?.headers);
    expect(headers.get("authorization")).toBe("Bearer dedicated-demi-line-access-token");
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("x-line-retry-key")).toBeNull();
    expect(JSON.parse(String(request?.body)) as unknown).toEqual({
      replyToken: "transient-reply-token",
      messages: [{ type: "text", text: "นัดหมายถัดไปของคุณ" }],
    });
  });

  it.each([
    [400, "LINE_PROVIDER_PERMANENT"],
    [404, "LINE_PROVIDER_PERMANENT"],
    [429, "LINE_PROVIDER_TRANSIENT"],
    [500, "LINE_PROVIDER_TRANSIENT"],
  ] as const)("normalizes Reply HTTP %i as %s without parsing the response body", async (status, code) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("private provider response", { status }),
    );
    const client = new LineMessagingClient(fetcher);

    await expect(client.replyText("transient-reply-token", "text")).rejects.toMatchObject({ code });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("normalizes network and timeout failures as transient without retrying", async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error("private network failure"));
    const client = new LineMessagingClient(fetcher);

    await expect(client.replyText("transient-reply-token", "text")).rejects.toMatchObject({
      code: "LINE_PROVIDER_TRANSIENT",
    });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("sends a text Reply with quick-reply actions exactly as given, on the bounded Reply request", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 200 }));
    const client = new LineMessagingClient(fetcher);
    const messages = [{
      type: "text" as const,
      text: "เลือกเมนูที่ต้องการด้านล่าง",
      quickReply: {
        items: [
          { type: "action" as const, action: { type: "uri" as const, label: "ยาของฉัน", uri: "https://demi.example.org/app/personal/medications" } },
          { type: "action" as const, action: { type: "message" as const, label: "ตรวจสอบนัดหมาย", text: "ตรวจสอบนัดหมาย" } },
        ],
      },
    }];

    await client.replyMessages("transient-reply-token", messages);

    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]?.[0]).toBe("https://api.line.me/v2/bot/message/reply");
    const request = fetcher.mock.calls[0]?.[1];
    expect(request).toMatchObject({ method: "POST", cache: "no-store" });
    expect(request?.signal).toBeInstanceOf(AbortSignal);
    const headers = new Headers(request?.headers);
    expect(headers.get("authorization")).toBe("Bearer dedicated-demi-line-access-token");
    expect(headers.get("x-line-retry-key")).toBeNull();
    expect(JSON.parse(String(request?.body)) as unknown).toEqual({ replyToken: "transient-reply-token", messages });
  });

  it.each([
    [400, "LINE_PROVIDER_PERMANENT"],
    [404, "LINE_PROVIDER_PERMANENT"],
    [429, "LINE_PROVIDER_TRANSIENT"],
    [500, "LINE_PROVIDER_TRANSIENT"],
  ] as const)("normalizes quick-reply HTTP %i as %s like a text Reply", async (status, code) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("private provider response", { status }));
    const client = new LineMessagingClient(fetcher);

    await expect(client.replyMessages("transient-reply-token", [{ type: "text", text: "text" }]))
      .rejects.toMatchObject({ code });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("normalizes quick-reply network failures as transient without retrying", async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error("private network failure"));
    const client = new LineMessagingClient(fetcher);

    await expect(client.replyMessages("transient-reply-token", [{ type: "text", text: "text" }]))
      .rejects.toMatchObject({ code: "LINE_PROVIDER_TRANSIENT" });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it.each([
    [200, "ACCEPTED"],
    [409, "DUPLICATE_ACCEPTED"],
    [400, "PERMANENT_FAILURE"],
    [429, "RETRYABLE_HTTP_FAILURE"],
    [500, "RETRYABLE_HTTP_FAILURE"],
    [503, "RETRYABLE_HTTP_FAILURE"],
  ] as const)("classifies Push HTTP %i as %s", async (status, expected) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("private provider detail", { status }));
    const client = new LineMessagingClient(fetcher);
    const text = "มีข้อมูลใน DEMI อัปเดตแล้ว กรุณาเข้าสู่ระบบ DEMI เพื่อตรวจสอบ";
    const retryKey = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

    await expect(client.pushText(`U${"a".repeat(32)}`, text, retryKey)).resolves.toEqual({ kind: expected });

    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]?.[0]).toBe("https://api.line.me/v2/bot/message/push");
    const request = fetcher.mock.calls[0]?.[1];
    const headers = new Headers(request?.headers);
    expect(headers.get("x-line-retry-key")).toBe(retryKey);
    expect(headers.get("authorization")).toBe("Bearer dedicated-demi-line-access-token");
    expect(JSON.parse(String(request?.body)) as unknown).toEqual({
      to: `U${"a".repeat(32)}`,
      messages: [{ type: "text", text }],
    });
    expect(request?.signal).toBeInstanceOf(AbortSignal);
  });

  it("uses only the access token required for Push", async () => {
    vi.stubEnv("DEMI_LINE_MESSAGING_CHANNEL_SECRET", undefined);
    vi.stubEnv("DEMI_LINE_MESSAGING_BOT_USER_ID", undefined);
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 200 }));
    const client = new LineMessagingClient(fetcher);

    await expect(client.pushText(`U${"a".repeat(32)}`, "recovery message", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"))
      .resolves.toEqual({ kind: "ACCEPTED" });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("fails Push safely when the access token is missing or malformed", async () => {
    vi.stubEnv("DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN", " ");
    const fetcher = vi.fn<typeof fetch>();
    const client = new LineMessagingClient(fetcher);

    await expect(client.pushText(`U${"a".repeat(32)}`, "recovery message", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"))
      .resolves.toEqual({ kind: "PERMANENT_FAILURE" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ["You have reached your monthly limit.", "QUOTA_EXHAUSTED"],
    ["YOU HAVE REACHED YOUR MONTHLY LIMIT.", "QUOTA_EXHAUSTED"],
    ["The API rate limit has been exceeded. Try again later.", "RETRYABLE_HTTP_FAILURE"],
  ] as const)("classifies a Push 429 with message %j as %s from the body alone", async (message, expected) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ message, details: [{ message: "private provider detail" }] }), {
        status: 429,
        headers: { "content-type": "application/json" },
      }),
    );
    const client = new LineMessagingClient(fetcher);

    const result = await client.pushText(`U${"c".repeat(32)}`, "approved generic copy", "cccccccc-cccc-4ccc-8ccc-cccccccccccc");
    expect(result).toEqual({ kind: expected });
    expect(JSON.stringify(result)).not.toContain("private provider detail");
    expect(JSON.stringify(result)).not.toContain("limit");
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it.each([
    ["invalid JSON", () => new Response("You have reached your monthly limit.", { status: 429 })],
    ["a non-string message", () => new Response(JSON.stringify({ message: ["You have reached your monthly limit."] }), { status: 429 })],
    ["a missing message", () => new Response(JSON.stringify({ details: [] }), { status: 429 })],
    ["an empty body", () => new Response(null, { status: 429 })],
    ["a body read that throws", () => {
      const response = new Response(null, { status: 429 });
      vi.spyOn(response, "json").mockRejectedValue(new Error("private body read failure"));
      return response;
    }],
  ] as const)("keeps a Push 429 with %s retryable", async (_case, respond) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(respond());
    const client = new LineMessagingClient(fetcher);

    const result = await client.pushText(`U${"c".repeat(32)}`, "approved generic copy", "cccccccc-cccc-4ccc-8ccc-cccccccccccc");
    expect(result).toEqual({ kind: "RETRYABLE_HTTP_FAILURE" });
    expect(JSON.stringify(result)).not.toContain("private");
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("classifies a Push transport timeout as ambiguous and does not retry inside the adapter", async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new DOMException("timeout", "TimeoutError"));
    const client = new LineMessagingClient(fetcher);

    await expect(client.pushText(`U${"b".repeat(32)}`, "approved generic copy", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"))
      .resolves.toEqual({ kind: "AMBIGUOUS_TRANSPORT_FAILURE" });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("does not make a Push request when the recipient or retry key is malformed", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const client = new LineMessagingClient(fetcher);

    await expect(client.pushText("not-a-line-user", "text", "not-a-uuid"))
      .resolves.toEqual({ kind: "PERMANENT_FAILURE" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("sends Flex messages through the same Push contract as text", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 200 }));
    const client = new LineMessagingClient(fetcher);
    const flex = {
      type: "flex" as const,
      altText: "นัดหมายใหม่",
      contents: {
        type: "bubble" as const,
        size: "mega" as const,
        body: { type: "box" as const, layout: "vertical" as const, contents: [{ type: "text" as const, text: "ทดสอบ" }] },
      },
    };
    const retryKey = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

    await expect(client.pushMessages(`U${"d".repeat(32)}`, [flex], retryKey)).resolves.toEqual({ kind: "ACCEPTED" });

    expect(fetcher.mock.calls[0]?.[0]).toBe("https://api.line.me/v2/bot/message/push");
    const request = fetcher.mock.calls[0]?.[1];
    const headers = new Headers(request?.headers);
    expect(headers.get("x-line-retry-key")).toBe(retryKey);
    expect(headers.get("authorization")).toBe("Bearer dedicated-demi-line-access-token");
    expect(headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(String(request?.body)) as unknown).toEqual({ to: `U${"d".repeat(32)}`, messages: [flex] });
    expect(request?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    [409, "DUPLICATE_ACCEPTED"],
    [400, "PERMANENT_FAILURE"],
    [429, "RETRYABLE_HTTP_FAILURE"],
    [502, "RETRYABLE_HTTP_FAILURE"],
  ] as const)("maps a Flex Push HTTP %i to %s", async (status, expected) => {
    const client = new LineMessagingClient(vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status })));
    await expect(client.pushMessages(`U${"a".repeat(32)}`, [{ type: "text", text: "x" }], "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"))
      .resolves.toEqual({ kind: expected });
  });

  it.each([0, 6])("does not send a Push with %i messages", async (count) => {
    const fetcher = vi.fn<typeof fetch>();
    const client = new LineMessagingClient(fetcher);
    const messages = Array.from({ length: count }, () => ({ type: "text" as const, text: "x" }));
    await expect(client.pushMessages(`U${"a".repeat(32)}`, messages, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"))
      .resolves.toEqual({ kind: "PERMANENT_FAILURE" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    [{ type: "none" }, { kind: "AVAILABLE", type: "NONE" }],
    [{ type: "none", value: 10 }, { kind: "AVAILABLE", type: "NONE" }],
    [{ type: "limited", value: 300 }, { kind: "AVAILABLE", type: "LIMITED", limit: 300 }],
    [{ type: "limited", value: 0 }, { kind: "AVAILABLE", type: "LIMITED", limit: 0 }],
    [{ type: "limited" }, { kind: "UNAVAILABLE" }],
    [{ type: "limited", value: -1 }, { kind: "UNAVAILABLE" }],
    [{ type: "limited", value: 1.5 }, { kind: "UNAVAILABLE" }],
    [{ type: "limited", value: "300" }, { kind: "UNAVAILABLE" }],
    [{ type: "limited", value: 2_147_483_648 }, { kind: "UNAVAILABLE" }],
    [{ type: "unknown" }, { kind: "UNAVAILABLE" }],
  ] as const)("reads the monthly message quota %j as %j", async (body, expected) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
    const client = new LineMessagingClient(fetcher);

    await expect(client.getMessageQuota()).resolves.toEqual(expected);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]?.[0]).toBe("https://api.line.me/v2/bot/message/quota");
    const request = fetcher.mock.calls[0]?.[1];
    expect(request?.method).toBe("GET");
    expect(new Headers(request?.headers).get("authorization")).toBe("Bearer dedicated-demi-line-access-token");
    expect(request?.cache).toBe("no-store");
    expect(request?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    [{ totalUsage: 0 }, { kind: "AVAILABLE", totalUsage: 0 }],
    [{ totalUsage: 1234, extra: true }, { kind: "AVAILABLE", totalUsage: 1234 }],
    [{}, { kind: "UNAVAILABLE" }],
    [{ totalUsage: -1 }, { kind: "UNAVAILABLE" }],
    [{ totalUsage: 2.5 }, { kind: "UNAVAILABLE" }],
    [{ totalUsage: null }, { kind: "UNAVAILABLE" }],
  ] as const)("reads this month's message consumption %j as %j", async (body, expected) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
    const client = new LineMessagingClient(fetcher);

    await expect(client.getMessageQuotaConsumption()).resolves.toEqual(expected);
    expect(fetcher.mock.calls[0]?.[0]).toBe("https://api.line.me/v2/bot/message/quota/consumption");
    expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).get("authorization")).toBe("Bearer dedicated-demi-line-access-token");
  });

  it.each([
    ["HTTP 401", () => Promise.resolve(new Response(JSON.stringify({ message: "private provider detail" }), { status: 401 }))],
    ["HTTP 429", () => Promise.resolve(new Response(JSON.stringify({ message: "private provider detail" }), { status: 429 }))],
    ["HTTP 500", () => Promise.resolve(new Response("private provider detail", { status: 500 }))],
    ["invalid JSON", () => Promise.resolve(new Response("private provider detail", { status: 200 }))],
    ["a timeout", () => Promise.reject(new DOMException("private timeout", "TimeoutError"))],
    ["a network failure", () => Promise.reject(new TypeError("private network failure"))],
  ] as const)("reports both quota reads as unavailable on %s without provider details", async (_case, respond) => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(respond);
    const client = new LineMessagingClient(fetcher);

    const results = [await client.getMessageQuota(), await client.getMessageQuotaConsumption()];
    expect(results).toEqual([{ kind: "UNAVAILABLE" }, { kind: "UNAVAILABLE" }]);
    expect(JSON.stringify(results)).not.toContain("private");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("does not read the quota when the Push access token is missing", async () => {
    vi.stubEnv("DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN", undefined);
    const fetcher = vi.fn<typeof fetch>();
    const client = new LineMessagingClient(fetcher);

    await expect(client.getMessageQuota()).resolves.toEqual({ kind: "UNAVAILABLE" });
    await expect(client.getMessageQuotaConsumption()).resolves.toEqual({ kind: "UNAVAILABLE" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    [200, "VALID"],
    [400, "INVALID"],
    [401, "UNAVAILABLE"],
    [500, "UNAVAILABLE"],
  ] as const)("validates message objects without sending them (HTTP %i -> %s)", async (status, expected) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response("{\"message\":\"provider detail\"}", { status }));
    const client = new LineMessagingClient(fetcher);
    const messages = [{ type: "text" as const, text: "x" }];

    await expect(client.validatePushMessages(messages)).resolves.toEqual({ kind: expected });
    expect(fetcher.mock.calls[0]?.[0]).toBe("https://api.line.me/v2/bot/message/validate/push");
    const request = fetcher.mock.calls[0]?.[1];
    expect(new Headers(request?.headers).get("x-line-retry-key")).toBeNull();
    expect(JSON.parse(String(request?.body)) as unknown).toEqual({ messages });
  });
});
