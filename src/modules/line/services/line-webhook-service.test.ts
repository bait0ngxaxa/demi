import { createHmac } from "node:crypto";

import {
  LineReachability,
  LineWebhookEventOutcome,
  LineWebhookEventType,
  LineWorkspaceRole,
  Prisma,
  type PrismaClient,
} from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LINE_PATIENT_NEXT_APPOINTMENT_MARKER } from "../domain/line-reactive-types";
import { LINE_RICH_MENU_BY_KEY, LINE_WORKSPACE_SWITCH_MARKER } from "../rich-menu/catalog";
import { lineWebhookInternals, processLineWebhookRequest } from "./line-webhook-service";

const secret = "dedicated-demi-line-messaging-secret";
const botUserId = `U${"b".repeat(32)}`;
const lineUserId = `U${"a".repeat(32)}`;
const eventPrefix = "01ARZ3NDEKTSV4RRFFQ69G5F";

function eventId(suffix: string): string {
  return `${eventPrefix}${suffix.padStart(2, "0")}`;
}

function signedRequest(body: string, signatureBody = body): Request {
  const signature = createHmac("sha256", secret).update(signatureBody).digest("base64");
  return new Request("https://demi.example.org/api/line/webhook", {
    method: "POST",
    headers: { "x-line-signature": signature, "content-type": "application/json" },
    body,
  });
}

function follow(id: string, type = "follow", userId = lineUserId, timestamp = 1_791_254_400_000) {
  return { type, webhookEventId: id, timestamp, source: { type: "user", userId } };
}

function patientNextAppointmentEvent(
  id: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    type: "postback",
    webhookEventId: id,
    timestamp: 1_791_254_400_000,
    source: { type: "user", userId: lineUserId },
    replyToken: "incoming-reply-token",
    mode: "active",
    deliveryContext: { isRedelivery: false },
    postback: { data: LINE_PATIENT_NEXT_APPOINTMENT_MARKER },
    ...overrides,
  };
}

function textMessageEvent(
  id: string,
  text: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    type: "message",
    webhookEventId: id,
    timestamp: 1_791_254_400_000,
    source: { type: "user", userId: lineUserId },
    replyToken: "incoming-reply-token",
    mode: "active",
    deliveryContext: { isRedelivery: false },
    message: { id: "468789577898262530", type: "text", quoteToken: "private-quote-token", text },
    ...overrides,
  };
}

function createDatabase() {
  const binding = {
    id: "1a9c6559-3f23-44b6-b920-07d176777772",
    userId: "83da3ab8-2895-4cab-bb63-19f807246288",
    lineUserId,
    unlinkedAt: null,
    lifecycleVersion: 1,
    reachability: LineReachability.UNKNOWN as LineReachability,
    reachabilityObservedAt: null as Date | null,
    presentationRole: null as LineWorkspaceRole | null,
    presentationRoleSelectedAt: null as Date | null,
    menuExpectedKey: null as string | null,
    menuSyncState: "UNKNOWN",
  };
  const eligibleUser = {
    id: binding.userId,
    personId: "5d8c28a8-865f-4d2c-a82d-638e3a07ed2f",
    status: "ACTIVE",
    roles: [{ role: "OSM" }],
    memberships: [],
    osmHospitalRelationships: [{ status: "ACTIVE", hospital: { status: "ACTIVE" } }],
  };
  const receipts = new Map<string, unknown>();
  const transaction = {
    $queryRaw: vi.fn(async () => []),
    lineAccountBinding: {
      findMany: vi.fn(async () => [binding]),
      findFirst: vi.fn(async () => ({ ...binding, user: { status: "ACTIVE" } })),
      updateMany: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        Object.assign(binding, data);
        return { count: 1 };
      }),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        Object.assign(binding, data);
        return binding;
      }),
    },
    user: { findUnique: vi.fn(async () => eligibleUser) },
    lineWebhookEventReceipt: {
      create: vi.fn(async ({ data }: { data: { webhookEventId: string } }) => {
        if (receipts.has(data.webhookEventId)) {
          throw new Prisma.PrismaClientKnownRequestError("duplicate receipt", { code: "P2002", clientVersion: "test" });
        }
        receipts.set(data.webhookEventId, data);
        return data;
      }),
      update: vi.fn(async ({ where, data }: { where: { webhookEventId: string }; data: Record<string, unknown> }) => {
        const prior = receipts.get(where.webhookEventId);
        if (!prior || typeof prior !== "object") throw new Error("expected an event receipt created in the current transaction");
        const updated = { ...prior, ...data };
        receipts.set(where.webhookEventId, updated);
        return updated;
      }),
    },
  };
  const database = {
    $transaction: vi.fn(async (operation: (tx: typeof transaction) => Promise<unknown>) => {
      const before = structuredClone(binding);
      const receiptsBefore = new Map(receipts);
      try {
        return await operation(transaction);
      } catch (error: unknown) {
        Object.assign(binding, before);
        receipts.clear();
        for (const [id, receipt] of receiptsBefore) receipts.set(id, receipt);
        throw error;
      }
    }),
    lineWebhookEventReceipt: {
      findUnique: vi.fn(async ({ where }: { where: { webhookEventId: string } }) => receipts.get(where.webhookEventId) ?? null),
    },
  };
  return { database: database as unknown as PrismaClient, transaction, binding, receipts };
}

function envelope(events: readonly unknown[], destination = botUserId, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ destination, events, ...extra });
}

describe("LINE webhook ingestion", () => {
  beforeEach(() => {
    vi.stubEnv("DEMI_LINE_MESSAGING_CHANNEL_SECRET", secret);
    vi.stubEnv("DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN", "dedicated-demi-line-access-token");
    vi.stubEnv("DEMI_LINE_MESSAGING_BOT_USER_ID", botUserId);
    vi.stubEnv("DEMI_LINE_LOGIN_CHANNEL_ID", "1234567890");
    vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "https://demi.example.org");
    vi.stubEnv("IDENTITY_HASH_SECRET", "line-test-identity-hash-secret-at-least-32");
  });

  afterEach(() => vi.unstubAllEnvs());

  it("accepts an empty event array and unknown additive fields without mutation", async () => {
    const harness = createDatabase();
    const body = envelope([], botUserId, { futureEnvelopeField: { ignored: true } });
    await expect(processLineWebhookRequest(signedRequest(body), harness.database)).resolves.toEqual({ accepted: 0, duplicates: 0, ignored: 0, bindingIds: [], reactiveWorkItems: [] });
    expect(harness.database.$transaction).not.toHaveBeenCalled();
  });

  it("applies a follow through the active Serializable transaction, in ascending binding order, once per event", async () => {
    const harness = createDatabase();
    const request = () => signedRequest(envelope([follow(eventId("70"))]));

    // The root double has no binding model or raw query, so any write outside the transaction would throw.
    await expect(processLineWebhookRequest(request(), harness.database)).resolves.toMatchObject({ accepted: 1, bindingIds: [harness.binding.id] });
    expect(harness.database.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
    expect(harness.transaction.lineAccountBinding.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { lineUserId }, orderBy: { id: "asc" } }),
    );
    expect(harness.transaction.$queryRaw).toHaveBeenCalledOnce();

    await expect(processLineWebhookRequest(request(), harness.database)).resolves.toMatchObject({ accepted: 0, duplicates: 1, bindingIds: [] });
    expect(harness.transaction.lineAccountBinding.updateMany).toHaveBeenCalledOnce();
  });

  it("rejects a signature over different bytes and rejects the wrong destination", async () => {
    const harness = createDatabase();
    const body = envelope([]);
    await expect(processLineWebhookRequest(signedRequest(body, `${body} `), harness.database)).rejects.toMatchObject({ code: "INVALID_LINE_IDENTITY" });
    await expect(processLineWebhookRequest(signedRequest(envelope([], lineUserId)), harness.database)).rejects.toMatchObject({ code: "INVALID_LINE_IDENTITY" });
    expect(harness.database.$transaction).not.toHaveBeenCalled();
  });

  it("durably accepts the exact legacy Patient appointment postback and emits only transient transport data", async () => {
    const harness = createDatabase();
    const event = patientNextAppointmentEvent(eventId("10"));
    const timestamp = event.timestamp;
    const result = await processLineWebhookRequest(
      signedRequest(envelope([event])),
      harness.database,
      { monotonicNow: () => 1_000 },
    );

    expect(result.accepted).toBe(1);
    expect(result.reactiveWorkItems).toEqual([
      {
        intent: "PATIENT_NEXT_APPOINTMENT",
        webhookEventId: eventId("10"),
        eventOccurredAt: new Date(timestamp),
        localExecutionDeadline: 46_000,
        lineUserId,
        replyToken: "incoming-reply-token",
        isRedelivery: false,
      },
    ]);
    expect(harness.receipts.get(eventId("10"))).toEqual({
      webhookEventId: eventId("10"),
      eventType: LineWebhookEventType.PATIENT_NEXT_APPOINTMENT,
      eventOccurredAt: new Date(timestamp),
      outcome: LineWebhookEventOutcome.ACCEPTED,
    });
    expect(JSON.stringify([...harness.receipts.values()])).not.toMatch(
      /replyToken|incoming-reply-token|lineUserId|scheduledAt|hospitalName|appointmentId|patientId/i,
    );
  });

  it("gives the Rich Menu message action text the same unthrottled appointment work as the legacy postback", async () => {
    const harness = createDatabase();
    const menuAction = LINE_RICH_MENU_BY_KEY.get("PATIENT_DIRECT")?.actions
      .find((action) => action.type === "message");
    if (menuAction?.type !== "message") throw new Error("Expected the Patient appointment message action");
    const events = [
      textMessageEvent(eventId("1A"), menuAction.text, { replyToken: "message-reply-token" }),
      patientNextAppointmentEvent(eventId("1B"), { replyToken: "postback-reply-token" }),
    ];

    const result = await processLineWebhookRequest(
      signedRequest(envelope(events)),
      harness.database,
      { monotonicNow: () => 1_000 },
    );

    expect(result).toMatchObject({ accepted: 2, duplicates: 0, ignored: 0 });
    expect(result.reactiveWorkItems).toEqual([eventId("1A"), eventId("1B")].map((webhookEventId, index) => ({
      intent: "PATIENT_NEXT_APPOINTMENT",
      webhookEventId,
      eventOccurredAt: new Date(1_791_254_400_000),
      localExecutionDeadline: 46_000,
      lineUserId,
      replyToken: index === 0 ? "message-reply-token" : "postback-reply-token",
      isRedelivery: false,
    })));
    for (const id of ["1A", "1B"]) {
      expect(harness.receipts.get(eventId(id))).toMatchObject({ eventType: LineWebhookEventType.PATIENT_NEXT_APPOINTMENT });
    }
    expect(harness.transaction.lineAccountBinding.findMany).not.toHaveBeenCalled();
  });

  it("ignores marker case, whitespace, prefix/suffix, arbitrary text, and unknown postbacks", async () => {
    const harness = createDatabase();
    const base = patientNextAppointmentEvent(eventId("11"));
    const events = [
      { ...base, webhookEventId: eventId("12"), postback: { data: LINE_PATIENT_NEXT_APPOINTMENT_MARKER.toLowerCase() } },
      { ...base, webhookEventId: eventId("13"), postback: { data: ` ${LINE_PATIENT_NEXT_APPOINTMENT_MARKER}` } },
      { ...base, webhookEventId: eventId("14"), postback: { data: `prefix-${LINE_PATIENT_NEXT_APPOINTMENT_MARKER}` } },
      { ...base, webhookEventId: eventId("15"), postback: { data: `${LINE_PATIENT_NEXT_APPOINTMENT_MARKER}-suffix` } },
      { ...base, webhookEventId: eventId("17"), postback: { data: "unknown-postback" } },
    ];

    const result = await processLineWebhookRequest(signedRequest(envelope(events)), harness.database);

    expect(result.ignored).toBe(events.length);
    expect(result.reactiveWorkItems).toEqual([]);
    expect(harness.receipts.size).toBe(0);
    expect(harness.transaction.lineAccountBinding.findMany).not.toHaveBeenCalled();
  });

  it("maps text keywords exactly after normalization and sends everything else to throttled HELP", async () => {
    const harness = createDatabase();
    const cases = [
      ["30", "นัด", "PATIENT_NEXT_APPOINTMENT", undefined],
      ["31", "  นัดหมาย\n", "PATIENT_NEXT_APPOINTMENT", undefined],
      ["32", "นัดถัดไป", "PATIENT_NEXT_APPOINTMENT", undefined],
      ["33", "เมนู", "HELP", false],
      ["34", "ช่วยเหลือ", "HELP", false],
      ["35", "ＨｅＬＰ", "HELP", false],
      ["36", " help ", "HELP", false],
      ["37", "นัด หมาย", "HELP", true],
      ["38", "ตรวจสอบนัดหมายครับ", "HELP", true],
      ["39", "นัดหมายพรุ่งนี้", "HELP", true],
      ["3A", "helpme", "HELP", true],
      ["3B", "", "HELP", true],
      ["3C", "ตรวจสอบนัดหมาย", "PATIENT_NEXT_APPOINTMENT", undefined],
    ] as const;

    const result = await processLineWebhookRequest(
      signedRequest(envelope(cases.map(([id, text]) => textMessageEvent(eventId(id), text)))),
      harness.database,
      { monotonicNow: () => 0 },
    );

    expect(result).toMatchObject({ accepted: cases.length, duplicates: 0, ignored: 0 });
    expect(result.reactiveWorkItems.map((item) => [
      item.webhookEventId,
      item.intent,
      item.intent === "HELP" ? item.throttled : undefined,
    ])).toEqual(cases.map(([id, , intent, throttled]) => [eventId(id), intent, throttled]));
    for (const [id, , intent] of cases) {
      expect(harness.receipts.get(eventId(id))).toEqual({
        webhookEventId: eventId(id),
        eventType: intent === "HELP" ? LineWebhookEventType.HELP : LineWebhookEventType.PATIENT_NEXT_APPOINTMENT,
        eventOccurredAt: new Date(1_791_254_400_000),
        outcome: LineWebhookEventOutcome.ACCEPTED,
      });
    }
    const persisted = JSON.stringify([...harness.receipts.values()]);
    const transient = JSON.stringify(result.reactiveWorkItems);
    for (const serialized of [persisted, transient]) {
      expect(serialized).not.toMatch(/นัด|เมนู|ช่วยเหลือ|helpme|ＨｅＬＰ|private-quote-token|468789577898262530|"text"/iu);
    }
    expect(harness.transaction.lineAccountBinding.findMany).not.toHaveBeenCalled();
  });

  it("ignores non-text messages and group or room text before any receipt", async () => {
    const harness = createDatabase();
    const events = [
      textMessageEvent(eventId("40"), "นัด", { source: { type: "group", groupId: "C".padEnd(33, "1"), userId: lineUserId } }),
      textMessageEvent(eventId("41"), "เมนู", { source: { type: "room", roomId: "R".padEnd(33, "1"), userId: lineUserId } }),
      textMessageEvent(eventId("42"), "นัด", { message: { id: "1", type: "sticker", packageId: "1", stickerId: "1" } }),
      textMessageEvent(eventId("43"), "นัด", { message: { id: "1", type: "image" } }),
      textMessageEvent(eventId("44"), "นัด", { message: { id: "1", type: "text" } }),
      textMessageEvent(eventId("45"), "นัด", { message: undefined }),
    ];

    const result = await processLineWebhookRequest(signedRequest(envelope(events)), harness.database);

    expect(result).toMatchObject({ accepted: 0, duplicates: 0, ignored: events.length });
    expect(result.reactiveWorkItems).toEqual([]);
    expect(harness.receipts.size).toBe(0);
    expect(harness.database.$transaction).not.toHaveBeenCalled();
  });

  it("records standby and token-less text with only the classified intent and no reply work", async () => {
    const harness = createDatabase();
    const events = [
      textMessageEvent(eventId("46"), "นัด", { mode: "standby", replyToken: undefined }),
      textMessageEvent(eventId("47"), "สวัสดี", { mode: "standby" }),
      textMessageEvent(eventId("48"), "เมนู", { replyToken: undefined }),
      textMessageEvent(eventId("49"), "สวัสดี", { replyToken: " " }),
    ];

    const result = await processLineWebhookRequest(signedRequest(envelope(events)), harness.database);

    expect(result).toMatchObject({ accepted: 4, ignored: 0 });
    expect(result.reactiveWorkItems).toEqual([]);
    expect([...harness.receipts.values()].map((receipt) => (receipt as { eventType: string }).eventType)).toEqual([
      LineWebhookEventType.PATIENT_NEXT_APPOINTMENT,
      LineWebhookEventType.HELP,
      LineWebhookEventType.HELP,
      LineWebhookEventType.HELP,
    ]);
    expect(JSON.stringify([...harness.receipts.values()])).not.toMatch(/สวัสดี|นัด|เมนู|"text"/u);
  });

  it("collapses a duplicated text event to one job and fails closed when a sibling changes intent", async () => {
    const harness = createDatabase();
    const first = textMessageEvent(eventId("4A"), "นัด", { replyToken: "first-token" });
    const duplicate = textMessageEvent(eventId("4A"), "นัด", { replyToken: "later-token", deliveryContext: { isRedelivery: true } });
    const changed = textMessageEvent(eventId("4A"), "เมนู", { replyToken: "changed-token" });

    const result = await processLineWebhookRequest(
      signedRequest(envelope([first, duplicate, changed])),
      harness.database,
    );

    expect(result).toMatchObject({ accepted: 1, duplicates: 1, ignored: 1 });
    expect(result.reactiveWorkItems).toHaveLength(1);
    expect(result.reactiveWorkItems[0]).toMatchObject({ intent: "PATIENT_NEXT_APPOINTMENT", replyToken: "first-token" });
    expect(harness.transaction.lineWebhookEventReceipt.create).toHaveBeenCalledOnce();

    const redelivered = await processLineWebhookRequest(
      signedRequest(envelope([textMessageEvent(eventId("4A"), "เมนู", { deliveryContext: { isRedelivery: true } })])),
      harness.database,
    );
    expect(redelivered).toMatchObject({ accepted: 0, duplicates: 0, ignored: 1 });
    expect(redelivered.reactiveWorkItems).toEqual([]);
  });

  it("ignores group and room appointment markers before any Patient/account lookup or receipt", async () => {
    const harness = createDatabase();
    const events = [
      patientNextAppointmentEvent(eventId("18"), { source: { type: "group", userId: lineUserId } }),
      patientNextAppointmentEvent(eventId("19"), { source: { type: "room", userId: lineUserId } }),
    ];

    const result = await processLineWebhookRequest(signedRequest(envelope(events)), harness.database);

    expect(result.ignored).toBe(2);
    expect(result.reactiveWorkItems).toEqual([]);
    expect(harness.receipts.size).toBe(0);
    expect(harness.transaction.lineAccountBinding.findMany).not.toHaveBeenCalled();
    expect(harness.transaction.user.findUnique).not.toHaveBeenCalled();
  });

  it("records standby and unusable-token events without reactive work", async () => {
    const harness = createDatabase();
    const events = [
      patientNextAppointmentEvent(eventId("1A"), { mode: "standby" }),
      patientNextAppointmentEvent(eventId("1B"), { replyToken: "  " }),
      patientNextAppointmentEvent(eventId("1C"), { replyToken: undefined }),
    ];

    const result = await processLineWebhookRequest(signedRequest(envelope(events)), harness.database);

    expect(result.accepted).toBe(3);
    expect(result.reactiveWorkItems).toEqual([]);
    expect(harness.receipts.size).toBe(3);
    for (const receipt of harness.receipts.values()) {
      expect(receipt).toMatchObject({
        eventType: LineWebhookEventType.PATIENT_NEXT_APPOINTMENT,
        outcome: LineWebhookEventOutcome.ACCEPTED,
      });
    }
    expect(harness.transaction.lineAccountBinding.findMany).not.toHaveBeenCalled();
  });

  it("limits malformed mode and delivery context to the new command classifier", async () => {
    const harness = createDatabase();
    const result = await processLineWebhookRequest(
      signedRequest(envelope([
        patientNextAppointmentEvent(eventId("1D"), { mode: "ACTIVE" }),
        patientNextAppointmentEvent(eventId("1E"), { deliveryContext: { isRedelivery: "false" } }),
        follow(eventId("1F"), "follow", lineUserId, 1_791_254_400_001),
      ])),
      harness.database,
    );

    expect(result.ignored).toBe(2);
    expect(result.accepted).toBe(1);
    expect(result.reactiveWorkItems).toEqual([]);
    expect(harness.binding.reachability).toBe(LineReachability.FRIEND);
  });

  it("accepts a representable provider timestamp ahead of local receipt time", async () => {
    const harness = createDatabase();
    const futureTimestamp = 1_900_000_000_000;
    const event = patientNextAppointmentEvent(eventId("20"), { timestamp: futureTimestamp });

    const result = await processLineWebhookRequest(
      signedRequest(envelope([event])),
      harness.database,
      { monotonicNow: () => 5_000 },
    );

    expect(result.accepted).toBe(1);
    expect(result.reactiveWorkItems[0]?.eventOccurredAt).toEqual(new Date(futureTimestamp));
    expect(result.reactiveWorkItems[0]?.localExecutionDeadline).toBe(50_000);
  });

  it("creates one same-envelope job and preserves its first eligible token context", async () => {
    const harness = createDatabase();
    const first = patientNextAppointmentEvent(eventId("21"), { replyToken: "first-token" });
    const duplicate = patientNextAppointmentEvent(eventId("21"), {
      replyToken: "later-token",
      deliveryContext: { isRedelivery: true },
    });

    const result = await processLineWebhookRequest(
      signedRequest(envelope([first, duplicate])),
      harness.database,
      { monotonicNow: () => 10_000 },
    );

    expect(result.accepted).toBe(1);
    expect(result.duplicates).toBe(1);
    expect(result.reactiveWorkItems).toHaveLength(1);
    expect(result.reactiveWorkItems[0]?.replyToken).toBe("first-token");
    expect(result.reactiveWorkItems[0]?.isRedelivery).toBe(false);
    expect(result.reactiveWorkItems[0]?.localExecutionDeadline).toBe(55_000);
    expect(harness.transaction.lineWebhookEventReceipt.create).toHaveBeenCalledOnce();
  });

  it.each([
    ["blank token", { replyToken: "  " }],
    ["standby", { mode: "standby" }],
  ])("selects the first eligible occurrence after a same-envelope %s receipt", async (_label, overrides) => {
    const harness = createDatabase();
    const first = patientNextAppointmentEvent(eventId("23"), overrides);
    const later = patientNextAppointmentEvent(eventId("23"), { replyToken: "later-token" });

    const result = await processLineWebhookRequest(
      signedRequest(envelope([first, later])),
      harness.database,
    );

    expect(result.accepted).toBe(1);
    expect(result.duplicates).toBe(1);
    expect(result.ignored).toBe(0);
    expect(result.reactiveWorkItems).toHaveLength(1);
    expect(result.reactiveWorkItems[0]?.replyToken).toBe("later-token");
    expect(harness.receipts.size).toBe(1);
    expect(harness.transaction.lineWebhookEventReceipt.create).toHaveBeenCalledOnce();
  });

  it("ignores a same-envelope timestamp conflict without replacing selected work", async () => {
    const harness = createDatabase();
    const first = patientNextAppointmentEvent(eventId("26"), { replyToken: "first-token" });
    const conflict = { ...first, timestamp: first.timestamp + 1, replyToken: "conflict-token" };

    const result = await processLineWebhookRequest(
      signedRequest(envelope([first, conflict])),
      harness.database,
    );

    expect(result).toMatchObject({ accepted: 1, duplicates: 0, ignored: 1 });
    expect(result.reactiveWorkItems).toHaveLength(1);
    expect(result.reactiveWorkItems[0]).toMatchObject({
      replyToken: "first-token", eventOccurredAt: new Date(first.timestamp),
    });
    expect(harness.receipts.size).toBe(1);
    expect(harness.transaction.lineWebhookEventReceipt.create).toHaveBeenCalledOnce();
  });

  it("selects canonical eligible work after receipt-only and conflicting siblings", async () => {
    const harness = createDatabase();
    const first = patientNextAppointmentEvent(eventId("27"), { replyToken: "" });
    const conflict = { ...first, timestamp: first.timestamp + 1, replyToken: "conflict-token" };
    const eligible = { ...first, replyToken: "canonical-token" };

    const result = await processLineWebhookRequest(
      signedRequest(envelope([first, conflict, eligible])),
      harness.database,
    );

    expect(result).toMatchObject({ accepted: 1, duplicates: 1, ignored: 1 });
    expect(result.reactiveWorkItems).toHaveLength(1);
    expect(result.reactiveWorkItems[0]).toMatchObject({
      replyToken: "canonical-token", eventOccurredAt: new Date(first.timestamp),
    });
    expect(harness.receipts.size).toBe(1);
    expect(harness.transaction.lineWebhookEventReceipt.create).toHaveBeenCalledOnce();
  });

  it.each([
    ["mode", { mode: "ACTIVE" }],
    ["delivery context", { deliveryContext: { isRedelivery: "false" } }],
    ["required common field", { timestamp: "invalid" }],
    ["group source", { source: { type: "group", userId: lineUserId } }],
  ])("does not let an ignored %s sibling poison a later valid occurrence", async (_label, overrides) => {
    const harness = createDatabase();
    const valid = patientNextAppointmentEvent(eventId("28"));

    const result = await processLineWebhookRequest(
      signedRequest(envelope([{ ...valid, ...overrides }, valid])),
      harness.database,
    );

    expect(result).toMatchObject({ accepted: 1, duplicates: 0, ignored: 1 });
    expect(result.reactiveWorkItems).toHaveLength(1);
    expect(result.reactiveWorkItems[0]?.replyToken).toBe(valid.replyToken);
    expect(harness.receipts.size).toBe(1);
    expect(harness.transaction.lineWebhookEventReceipt.create).toHaveBeenCalledOnce();
    expect(harness.transaction.user.findUnique).not.toHaveBeenCalled();
  });

  it("allows a durable matching sibling after an initial durable timestamp conflict", async () => {
    const harness = createDatabase();
    const canonical = patientNextAppointmentEvent(eventId("29"), { replyToken: "canonical-token" });
    const receipt = {
      webhookEventId: canonical.webhookEventId,
      eventType: LineWebhookEventType.PATIENT_NEXT_APPOINTMENT,
      eventOccurredAt: new Date(canonical.timestamp),
      outcome: LineWebhookEventOutcome.ACCEPTED,
    };
    harness.receipts.set(canonical.webhookEventId, receipt);

    const result = await processLineWebhookRequest(
      signedRequest(envelope([
        { ...canonical, timestamp: canonical.timestamp + 1, replyToken: "conflict-token" },
        canonical,
      ])),
      harness.database,
    );

    expect(result).toMatchObject({ accepted: 0, duplicates: 1, ignored: 1 });
    expect(result.reactiveWorkItems).toHaveLength(1);
    expect(result.reactiveWorkItems[0]).toMatchObject({
      replyToken: "canonical-token", eventOccurredAt: new Date(canonical.timestamp),
    });
    expect(harness.receipts.size).toBe(1);
    expect(harness.receipts.get(canonical.webhookEventId)).toEqual(receipt);
    expect(harness.transaction.lineWebhookEventReceipt.create).toHaveBeenCalledTimes(2);
    expect(harness.database.lineWebhookEventReceipt.findUnique).toHaveBeenCalledTimes(2);
  });

  it("allows matching duplicates in new requests to create a fresh current-work item", async () => {
    const harness = createDatabase();
    const first = patientNextAppointmentEvent(eventId("22"), { replyToken: "first-token" });
    const redelivery = patientNextAppointmentEvent(eventId("22"), {
      replyToken: "fresh-inbound-token",
      deliveryContext: { isRedelivery: true },
    });
    const originalResult = await processLineWebhookRequest(
      signedRequest(envelope([first])),
      harness.database,
      { monotonicNow: () => 1_000 },
    );
    const redeliveryResult = await processLineWebhookRequest(
      signedRequest(envelope([redelivery])),
      harness.database,
      { monotonicNow: () => 20_000 },
    );

    expect(originalResult.reactiveWorkItems[0]).not.toBe(redeliveryResult.reactiveWorkItems[0]);
    expect(redeliveryResult.duplicates).toBe(1);
    expect(redeliveryResult.reactiveWorkItems[0]).toMatchObject({
      replyToken: "fresh-inbound-token",
      isRedelivery: true,
      localExecutionDeadline: 65_000,
    });
    expect(harness.transaction.lineWebhookEventReceipt.create).toHaveBeenCalledTimes(2);
    expect(harness.receipts.size).toBe(1);
  });

  it("fails closed on receipt event ID type/time conflicts", async () => {
    const harness = createDatabase();
    const typeConflictId = eventId("23");
    const timeConflictId = eventId("24");
    const eventOccurredAt = new Date(1_791_254_400_000);
    harness.receipts.set(typeConflictId, {
      webhookEventId: typeConflictId,
      eventType: LineWebhookEventType.FOLLOW,
      eventOccurredAt,
      acceptedAt: eventOccurredAt,
      outcome: LineWebhookEventOutcome.IGNORED,
    });
    harness.receipts.set(timeConflictId, {
      webhookEventId: timeConflictId,
      eventType: LineWebhookEventType.PATIENT_NEXT_APPOINTMENT,
      eventOccurredAt: new Date(eventOccurredAt.getTime() - 1),
      acceptedAt: eventOccurredAt,
      outcome: LineWebhookEventOutcome.ACCEPTED,
    });

    const result = await processLineWebhookRequest(
      signedRequest(envelope([
        patientNextAppointmentEvent(typeConflictId),
        patientNextAppointmentEvent(timeConflictId),
      ])),
      harness.database,
    );

    expect(result.ignored).toBe(2);
    expect(result.reactiveWorkItems).toEqual([]);
    expect(harness.receipts.get(typeConflictId)).toMatchObject({
      eventType: LineWebhookEventType.FOLLOW,
    });
  });

  it("treats an unconfirmed unique conflict as durable acceptance failure", async () => {
    const harness = createDatabase();
    const id = eventId("25");
    harness.receipts.set(id, {
      webhookEventId: id,
      eventType: LineWebhookEventType.PATIENT_NEXT_APPOINTMENT,
      eventOccurredAt: new Date(1_791_254_400_000),
      acceptedAt: new Date(),
      outcome: LineWebhookEventOutcome.ACCEPTED,
    });
    vi.mocked(harness.database.lineWebhookEventReceipt.findUnique).mockResolvedValueOnce(null);

    await expect(
      processLineWebhookRequest(
        signedRequest(envelope([patientNextAppointmentEvent(id)])),
        harness.database,
      ),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("enforces the exact local 1 MiB cap and has no event-count cap", async () => {
    const harness = createDatabase();
    const prefix = `{"destination":"${botUserId}","events":[],"future":"`;
    const suffix = `"}`;
    const exactBody = `${prefix}${"x".repeat(lineWebhookInternals.MAX_WEBHOOK_BODY_BYTES - prefix.length - suffix.length)}${suffix}`;
    await expect(processLineWebhookRequest(signedRequest(exactBody), harness.database)).resolves.toMatchObject({ accepted: 0 });

    const oversized = `${exactBody} `;
    await expect(processLineWebhookRequest(signedRequest(oversized), harness.database)).rejects.toMatchObject({ code: "LINE_PROVIDER_PERMANENT" });

    const futureEvents = Array.from({ length: 101 }, (_value, index) => ({
      type: "future_event",
      webhookEventId: eventId(`${"0123456789ABCDEFGHJKMNPQRSTVWXYZ"[index >> 5]}${"0123456789ABCDEFGHJKMNPQRSTVWXYZ"[index & 31]}`),
      timestamp: 1_791_254_400_000,
      additive: true,
    }));
    const result = await processLineWebhookRequest(signedRequest(envelope(futureEvents)), harness.database);
    expect(result).toEqual({ accepted: 0, duplicates: 0, ignored: 101, bindingIds: [], reactiveWorkItems: [] });
    expect(harness.transaction.lineWebhookEventReceipt.create).not.toHaveBeenCalled();
  });

  it("skips malformed, group, and unsupported siblings while atomically recording a valid follow", async () => {
    const harness = createDatabase();
    const supported = [
      follow(eventId("1")),
      follow(eventId("2"), "follow", "", 1_791_254_400_001),
      follow(eventId("3"), "follow", lineUserId, 1_791_254_400_002),
      { type: "message", webhookEventId: eventId("4"), timestamp: 1_791_254_400_003, source: { type: "user", userId: lineUserId }, message: { type: "text", text: "ignored" } },
      { type: "follow", webhookEventId: "invalid", timestamp: 1_791_254_400_004 },
    ];
    const result = await processLineWebhookRequest(signedRequest(envelope(supported)), harness.database);
    expect(result.accepted).toBe(2);
    expect(result.ignored).toBe(3);
    expect(result.bindingIds).toEqual([harness.binding.id]);
    expect(harness.binding.reachability).toBe(LineReachability.FRIEND);
    expect(harness.receipts.size).toBe(2);
  });

  it("deduplicates redelivery without replaying its binding mutation", async () => {
    const harness = createDatabase();
    const body = envelope([follow(eventId("5"))]);
    await expect(processLineWebhookRequest(signedRequest(body), harness.database)).resolves.toEqual({
      accepted: 1,
      duplicates: 0,
      ignored: 0,
      bindingIds: [harness.binding.id],
      reactiveWorkItems: [],
    });
    const observedAt = harness.binding.reachabilityObservedAt;
    await expect(processLineWebhookRequest(signedRequest(body), harness.database)).resolves.toEqual({
      accepted: 0,
      duplicates: 1,
      ignored: 0,
      bindingIds: [],
      reactiveWorkItems: [],
    });
    expect(harness.binding.reachability).toBe(LineReachability.FRIEND);
    expect(harness.binding.reachabilityObservedAt).toEqual(observedAt);
  });

  it("syncs Option C only for a known successful alias and currently eligible workspace", async () => {
    const harness = createDatabase();
    const osmMenu = LINE_RICH_MENU_BY_KEY.get("OSM_DIRECT");
    if (!osmMenu) throw new Error("Expected OSM direct menu");
    const valid = {
      type: "postback",
      webhookEventId: eventId("6"),
      timestamp: 1_791_254_400_010,
      source: { type: "user", userId: lineUserId },
      postback: { data: LINE_WORKSPACE_SWITCH_MARKER, params: { status: "SUCCESS", newRichMenuAliasId: osmMenu.alias } },
      futureEventField: "ignored",
    };
    const result = await processLineWebhookRequest(signedRequest(envelope([valid])), harness.database);
    expect(result.bindingIds).toEqual([harness.binding.id]);
    expect(harness.binding.presentationRole).toBe(LineWorkspaceRole.OSM);

    const updateCount = harness.transaction.lineAccountBinding.update.mock.calls.length;
    harness.binding.presentationRole = null;
    harness.binding.presentationRoleSelectedAt = null;
    await expect(processLineWebhookRequest(signedRequest(envelope([valid])), harness.database))
      .resolves.toEqual({ accepted: 0, duplicates: 1, ignored: 0, bindingIds: [], reactiveWorkItems: [] });
    expect(harness.binding.presentationRole).toBeNull();
    expect(harness.transaction.lineAccountBinding.update).toHaveBeenCalledTimes(updateCount);

    const previousRole = harness.binding.presentationRole;
    const wrongMarker = { ...valid, webhookEventId: eventId("7"), postback: { ...valid.postback, data: "client-value" } };
    const unknownStatus = { ...valid, webhookEventId: eventId("8"), postback: { ...valid.postback, params: { ...valid.postback.params, status: "FUTURE" } } };
    const unknownAlias = { ...valid, webhookEventId: eventId("9"), postback: { ...valid.postback, params: { status: "SUCCESS", newRichMenuAliasId: "future_alias" } } };
    const ignoredResult = await processLineWebhookRequest(signedRequest(envelope([wrongMarker, unknownStatus, unknownAlias])), harness.database);
    expect(ignoredResult.bindingIds).toEqual([]);
    expect(harness.binding.presentationRole).toBe(previousRole);
  });

  it("makes equal timestamp conflicts UNKNOWN and ignores older observations", async () => {
    const harness = createDatabase();
    const timestamp = 1_791_254_400_020;
    await processLineWebhookRequest(signedRequest(envelope([
      follow(eventId("A"), "follow", lineUserId, timestamp),
      follow(eventId("B"), "unfollow", lineUserId, timestamp),
    ])), harness.database);
    expect(harness.binding.reachability).toBe(LineReachability.UNKNOWN);
    expect(harness.binding.reachabilityObservedAt).toEqual(new Date(timestamp));

    await processLineWebhookRequest(signedRequest(envelope([
      follow(eventId("C"), "follow", lineUserId, timestamp - 1),
    ])), harness.database);
    expect(harness.binding.reachability).toBe(LineReachability.UNKNOWN);
    expect(harness.transaction.lineAccountBinding.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ reachability: LineReachability.UNKNOWN }),
    }));
  });

  it("does not persist a switch postback from another source or for a revoked workspace", async () => {
    const harness = createDatabase();
    const osmMenu = LINE_RICH_MENU_BY_KEY.get("OSM_DIRECT");
    if (!osmMenu) throw new Error("Expected OSM direct menu");
    const event = {
      type: "postback",
      webhookEventId: eventId("D"),
      timestamp: 1_791_254_400_030,
      source: { type: "group", userId: lineUserId },
      postback: { data: LINE_WORKSPACE_SWITCH_MARKER, params: { status: "SUCCESS", newRichMenuAliasId: osmMenu.alias } },
    };
    await processLineWebhookRequest(signedRequest(envelope([event])), harness.database);
    expect(harness.transaction.lineAccountBinding.update).not.toHaveBeenCalled();

    harness.transaction.user.findUnique.mockResolvedValueOnce({
      id: harness.binding.userId,
      personId: "5d8c28a8-865f-4d2c-a82d-638e3a07ed2f",
      status: "ACTIVE",
      roles: [],
      memberships: [],
      osmHospitalRelationships: [],
    });
    const revoked = { ...event, webhookEventId: eventId("E"), source: { type: "user", userId: lineUserId } };
    await processLineWebhookRequest(signedRequest(envelope([revoked])), harness.database);
    expect(harness.binding.presentationRole).toBeNull();
  });
});
