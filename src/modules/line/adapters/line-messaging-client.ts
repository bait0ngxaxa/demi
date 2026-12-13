import "server-only";

import { z } from "zod";

import { getLineMessagingEnv, getLineMessagingPushEnv } from "@/lib/env/server";

import { LineFailure } from "../domain/line-errors";
import type { LineMenuDefinition } from "../rich-menu/catalog";
import { getLineMenuDefinition, LINE_WORKSPACE_SWITCH_MARKER } from "../rich-menu/catalog";
import { getLineMenuLayout } from "../rich-menu/layout";
import { buildLineIntentUrl } from "../services/line-deep-link-builder";

const richMenuSchema = z.object({ richMenuId: z.string() }).passthrough();
// These arrays describe authenticated LINE API responses. Pagination and menu sizes
// belong to LINE, so the inbound webhook batch limit does not apply here.
const richMenuListSchema = z.object({ richmenus: z.array(z.object({ richMenuId: z.string(), name: z.string().optional() }).passthrough()) }).passthrough();
const aliasListSchema = z.object({ aliases: z.array(z.object({ richMenuAliasId: z.string(), richMenuId: z.string() }).passthrough()) }).passthrough();
const aliasSchema = z.object({ richMenuAliasId: z.string(), richMenuId: z.string() }).passthrough();
const currentMenuSchema = z.object({ richMenuId: z.string() }).passthrough();
const richMenuInfoSchema = z.object({ richMenuId: z.string(), name: z.string(), size: z.object({ width: z.number(), height: z.number() }), areas: z.array(z.unknown()) }).passthrough();
// LINE distinguishes the causes of a Push 429 only by the error body's `message`.
const pushErrorBodySchema = z.object({ message: z.string() }).passthrough();
// Bounded to PostgreSQL INTEGER, where the scheduler stores the snapshot.
const messageCountSchema = z.number().int().nonnegative().max(2_147_483_647);
const messageQuotaSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }).passthrough(),
  z.object({ type: z.literal("limited"), value: messageCountSchema }).passthrough(),
]);
const messageQuotaConsumptionSchema = z.object({ totalUsage: messageCountSchema }).passthrough();

export type LineRichMenuAction =
  | { type: "uri"; label: string; uri: string }
  | { type: "richmenuswitch"; label: string; richMenuAliasId: string; data: string }
  | { type: "message"; label: string; text: string };

export type LineQuickReplyAction =
  | { type: "uri"; label: string; uri: string }
  | { type: "message"; label: string; text: string };

export type LineQuickReply = { items: { type: "action"; action: LineQuickReplyAction }[] };

export type LineTextMessage = {
  type: "text";
  text: string;
  quickReply?: LineQuickReply;
};

/** Reactive replies send text with an optional Quick Reply. */
export type LineReplyMessage = LineTextMessage;

/**
 * Minimal local Flex types: only the components DEMI's notification card emits
 * (ADR-0033 D3). Newer-version properties (deca/hecto, scaling, maxWidth,
 * maxHeight, lineSpacing, video) are deliberately not representable.
 */
export type LineFlexUriAction = { type: "uri"; label: string; uri: string };

export type LineFlexText = {
  type: "text";
  text: string;
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  weight?: "regular" | "bold";
  color?: string;
  wrap?: boolean;
  flex?: number;
  margin?: "none" | "xs" | "sm" | "md" | "lg" | "xl";
};

export type LineFlexSeparator = { type: "separator"; margin?: "none" | "xs" | "sm" | "md" | "lg" | "xl"; color?: string };

export type LineFlexButton = {
  type: "button";
  action: LineFlexUriAction;
  style?: "primary" | "secondary" | "link";
  color?: string;
  height?: "sm" | "md";
};

export type LineFlexBox = {
  type: "box";
  layout: "vertical" | "horizontal" | "baseline";
  contents: LineFlexComponent[];
  spacing?: "none" | "xs" | "sm" | "md" | "lg" | "xl";
  margin?: "none" | "xs" | "sm" | "md" | "lg" | "xl";
  paddingAll?: string;
  backgroundColor?: string;
};

export type LineFlexComponent = LineFlexBox | LineFlexText | LineFlexSeparator | LineFlexButton;

export type LineFlexBubble = {
  type: "bubble";
  size: "kilo" | "mega";
  header?: LineFlexBox;
  body?: LineFlexBox;
  footer?: LineFlexBox;
};

export type LineFlexMessage = {
  type: "flex";
  altText: string;
  contents: LineFlexBubble;
  quickReply?: LineQuickReply;
};

export type LineMessage = LineTextMessage | LineFlexMessage;

export type LineMessageValidationResult = { kind: "VALID" } | { kind: "INVALID" } | { kind: "UNAVAILABLE" };

export type LinePushResult =
  | { kind: "ACCEPTED" }
  | { kind: "DUPLICATE_ACCEPTED" }
  | { kind: "RETRYABLE_HTTP_FAILURE" }
  /** 429 for the channel's monthly message quota: LINE did not accept the message. */
  | { kind: "QUOTA_EXHAUSTED" }
  | { kind: "AMBIGUOUS_TRANSPORT_FAILURE" }
  | { kind: "PERMANENT_FAILURE" };

/** The channel's monthly target: NONE has no limit; LIMITED is free plus additional messages. */
export type LineMessageQuotaResult =
  | { kind: "AVAILABLE"; type: "NONE" }
  | { kind: "AVAILABLE"; type: "LIMITED"; limit: number }
  | { kind: "UNAVAILABLE" };

/** LINE documents this month's consumption as approximate. */
export type LineMessageQuotaConsumptionResult =
  | { kind: "AVAILABLE"; totalUsage: number }
  | { kind: "UNAVAILABLE" };

export type LineRichMenuArea = {
  bounds: { x: number; y: number; width: number; height: number };
  action: LineRichMenuAction;
};

export type LineRichMenuPayload = {
  size: { width: 2500; height: 1686 };
  selected: boolean;
  name: string;
  chatBarText: string;
  areas: LineRichMenuArea[];
};

export function createLineRichMenuPayload(
  menu: LineMenuDefinition,
  menuName = `DEMI ${menu.key}`,
): LineRichMenuPayload {
  const layout = getLineMenuLayout(menu);
  const roleSet = menu.key.startsWith("CHOOSER_")
    ? menu.key.slice("CHOOSER_".length).split("_")
    : menu.key.split("_").slice(1);
  const areas = layout.actionAreas.map(({ action, bounds }): LineRichMenuArea => {
    let providerAction: LineRichMenuAction;
    if (action.type === "uri") {
      providerAction = { type: "uri", label: action.label, uri: buildLineIntentUrl(action.intent) };
    } else if (action.type === "message") {
      providerAction = { type: "message", label: action.label, text: action.text };
    } else {
      const targetKey = roleSet.length === 1 ? `${action.role}_DIRECT` : `${action.role}_${roleSet.join("_")}`;
      const targetMenu = getLineMenuDefinition(targetKey);
      providerAction = { type: "richmenuswitch", label: action.label, richMenuAliasId: targetMenu.alias, data: LINE_WORKSPACE_SWITCH_MARKER };
    }
    return { bounds, action: providerAction };
  });
  return { size: { width: 2500, height: 1686 }, selected: true, name: menuName, chatBarText: "เมนู DEMI", areas };
}

/**
 * A Push 429 is a monthly-quota rejection only when its body says so; a rate
 * limit, an unreadable body or any other message stays retryable. The body is
 * never returned, logged or persisted.
 */
async function classifyPushTooManyRequests(response: Response): Promise<LinePushResult> {
  try {
    const parsed = pushErrorBodySchema.safeParse(await response.json());
    return parsed.success && /monthly limit/iu.test(parsed.data.message)
      ? { kind: "QUOTA_EXHAUSTED" }
      : { kind: "RETRYABLE_HTTP_FAILURE" };
  } catch {
    return { kind: "RETRYABLE_HTTP_FAILURE" };
  }
}

export class LineMessagingClient {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  private async request(path: string, init: RequestInit = {}, host = "https://api.line.me"): Promise<Response> {
    const { DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN } = getLineMessagingEnv();
    try {
      const response = await this.fetcher(`${host}${path}`, {
        ...init,
        headers: {
          authorization: `Bearer ${DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN}`,
          ...init.headers,
        },
        signal: AbortSignal.timeout(12_000),
        cache: "no-store",
      });
      if (!response.ok && response.status !== 404) {
        throw new LineFailure(response.status >= 500 || response.status === 429 ? "LINE_PROVIDER_TRANSIENT" : "LINE_PROVIDER_PERMANENT");
      }
      return response;
    } catch (error: unknown) {
      if (error instanceof LineFailure) throw error;
      throw new LineFailure("LINE_PROVIDER_TRANSIENT");
    }
  }

  async replyText(replyToken: string, text: string): Promise<void> {
    await this.replyMessages(replyToken, [{ type: "text", text }]);
  }

  async replyMessages(replyToken: string, messages: readonly LineMessage[]): Promise<void> {
    const response = await this.request("/v2/bot/message/reply", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ replyToken, messages }),
    });
    if (!response.ok) {
      throw new LineFailure(
        response.status === 429 || response.status >= 500
          ? "LINE_PROVIDER_TRANSIENT"
          : "LINE_PROVIDER_PERMANENT",
      );
    }
  }

  async pushText(lineUserId: string, text: string, retryKey: string): Promise<LinePushResult> {
    return this.pushMessages(lineUserId, [{ type: "text", text }], retryKey);
  }

  /**
   * One Push request. `retryKey` is sent as X-Line-Retry-Key, so a caller that
   * retries must send byte-identical `messages` with the same key.
   */
  async pushMessages(lineUserId: string, messages: readonly LineMessage[], retryKey: string): Promise<LinePushResult> {
    if (
      !/^U[0-9a-f]{32}$/iu.test(lineUserId) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(retryKey) ||
      messages.length < 1 || messages.length > 5
    ) {
      return { kind: "PERMANENT_FAILURE" };
    }

    let accessToken: string;
    try {
      accessToken = getLineMessagingPushEnv().DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN;
    } catch {
      return { kind: "PERMANENT_FAILURE" };
    }

    try {
      const response = await this.fetcher("https://api.line.me/v2/bot/message/push", {
        method: "POST",
        headers: {
          authorization: `Bearer ${accessToken}`,
          "content-type": "application/json",
          "x-line-retry-key": retryKey,
        },
        body: JSON.stringify({ to: lineUserId, messages }),
        signal: AbortSignal.timeout(8_000),
        cache: "no-store",
      });

      if (response.status === 409) return { kind: "DUPLICATE_ACCEPTED" };
      if (response.ok) return { kind: "ACCEPTED" };
      if (response.status === 429) return classifyPushTooManyRequests(response);
      if (response.status >= 500) return { kind: "RETRYABLE_HTTP_FAILURE" };
      return { kind: "PERMANENT_FAILURE" };
    } catch {
      return { kind: "AMBIGUOUS_TRANSPORT_FAILURE" };
    }
  }

  /**
   * Operator check only (`npm run line:flex:validate`): LINE validates the
   * message objects without sending anything. The provider's error detail is
   * not returned, so nothing from the response can reach a log.
   */
  async validatePushMessages(messages: readonly LineMessage[]): Promise<LineMessageValidationResult> {
    if (messages.length < 1 || messages.length > 5) return { kind: "INVALID" };
    let accessToken: string;
    try {
      accessToken = getLineMessagingPushEnv().DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN;
    } catch {
      return { kind: "UNAVAILABLE" };
    }
    try {
      const response = await this.fetcher("https://api.line.me/v2/bot/message/validate/push", {
        method: "POST",
        headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
        body: JSON.stringify({ messages }),
        signal: AbortSignal.timeout(8_000),
        cache: "no-store",
      });
      if (response.ok) return { kind: "VALID" };
      return response.status === 400 ? { kind: "INVALID" } : { kind: "UNAVAILABLE" };
    } catch {
      return { kind: "UNAVAILABLE" };
    }
  }

  /** Operator telemetry for the scheduler tick; any failure is UNAVAILABLE and nothing from LINE is logged. */
  async getMessageQuota(): Promise<LineMessageQuotaResult> {
    const body = await this.readPushChannelJson("https://api.line.me/v2/bot/message/quota");
    if (!body.ok) return { kind: "UNAVAILABLE" };
    const parsed = messageQuotaSchema.safeParse(body.value);
    if (!parsed.success) return { kind: "UNAVAILABLE" };
    return parsed.data.type === "none"
      ? { kind: "AVAILABLE", type: "NONE" }
      : { kind: "AVAILABLE", type: "LIMITED", limit: parsed.data.value };
  }

  /** Operator telemetry for the scheduler tick; any failure is UNAVAILABLE and nothing from LINE is logged. */
  async getMessageQuotaConsumption(): Promise<LineMessageQuotaConsumptionResult> {
    const body = await this.readPushChannelJson("https://api.line.me/v2/bot/message/quota/consumption");
    if (!body.ok) return { kind: "UNAVAILABLE" };
    const parsed = messageQuotaConsumptionSchema.safeParse(body.value);
    return parsed.success ? { kind: "AVAILABLE", totalUsage: parsed.data.totalUsage } : { kind: "UNAVAILABLE" };
  }

  /** One GET with the Push access token, in the bounded Push style; missing env, non-2xx, timeout or bad JSON fail. */
  private async readPushChannelJson(url: string): Promise<{ ok: true; value: unknown } | { ok: false }> {
    let accessToken: string;
    try {
      accessToken = getLineMessagingPushEnv().DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN;
    } catch {
      return { ok: false };
    }
    try {
      const response = await this.fetcher(url, {
        method: "GET",
        headers: { authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(8_000),
        cache: "no-store",
      });
      if (!response.ok) return { ok: false };
      const value: unknown = await response.json();
      return { ok: true, value };
    } catch {
      return { ok: false };
    }
  }

  async listRichMenus(): Promise<readonly { richMenuId: string; name: string | null }[]> {
    const response = await this.request("/v2/bot/richmenu/list");
    const parsed = richMenuListSchema.safeParse(await response.json());
    if (!response.ok || !parsed.success) throw new LineFailure("LINE_PROVIDER_PERMANENT");
    return parsed.data.richmenus.map(({ richMenuId, name }) => ({ richMenuId, name: name ?? null }));
  }

  async getRichMenu(richMenuId: string): Promise<z.infer<typeof richMenuInfoSchema>> {
    const response = await this.request(`/v2/bot/richmenu/${encodeURIComponent(richMenuId)}`);
    const parsed = richMenuInfoSchema.safeParse(await response.json());
    if (!response.ok || !parsed.success) throw new LineFailure("LINE_PROVIDER_PERMANENT");
    return parsed.data;
  }

  async validateRichMenu(payload: LineRichMenuPayload): Promise<void> {
    const response = await this.request("/v2/bot/richmenu/validate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    if (!response.ok) throw new LineFailure("LINE_PROVIDER_PERMANENT");
  }

  async createRichMenu(payload: LineRichMenuPayload): Promise<string> {
    const response = await this.request("/v2/bot/richmenu", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const parsed = richMenuSchema.safeParse(await response.json());
    if (!response.ok || !parsed.success) throw new LineFailure("LINE_PROVIDER_PERMANENT");
    return parsed.data.richMenuId;
  }

  async uploadRichMenuImage(richMenuId: string, image: Uint8Array, contentType = "image/png"): Promise<void> {
    const response = await this.request(`/v2/bot/richmenu/${encodeURIComponent(richMenuId)}/content`, { method: "POST", headers: { "content-type": contentType }, body: Buffer.from(image) }, "https://api-data.line.me");
    if (!response.ok) throw new LineFailure("LINE_PROVIDER_PERMANENT");
  }

  async getRichMenuImage(richMenuId: string): Promise<Uint8Array | null> {
    const response = await this.request(`/v2/bot/richmenu/${encodeURIComponent(richMenuId)}/content`, {}, "https://api-data.line.me");
    if (response.status === 404) return null;
    if (!response.ok) throw new LineFailure("LINE_PROVIDER_PERMANENT");
    return new Uint8Array(await response.arrayBuffer());
  }

  async listAliases(): Promise<readonly { richMenuAliasId: string; richMenuId: string }[]> {
    const response = await this.request("/v2/bot/richmenu/alias/list");
    const parsed = aliasListSchema.safeParse(await response.json());
    if (!response.ok || !parsed.success) throw new LineFailure("LINE_PROVIDER_PERMANENT");
    return parsed.data.aliases;
  }

  async createAlias(aliasId: string, richMenuId: string): Promise<void> {
    const response = await this.request("/v2/bot/richmenu/alias", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ richMenuAliasId: aliasId, richMenuId }) });
    if (!response.ok) throw new LineFailure("LINE_PROVIDER_PERMANENT");
  }

  async updateAlias(aliasId: string, richMenuId: string): Promise<void> {
    const response = await this.request(`/v2/bot/richmenu/alias/${encodeURIComponent(aliasId)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ richMenuId }) });
    if (!response.ok) throw new LineFailure("LINE_PROVIDER_PERMANENT");
  }

  async getAlias(aliasId: string): Promise<string | null> {
    const response = await this.request(`/v2/bot/richmenu/alias/${encodeURIComponent(aliasId)}`);
    if (response.status === 404) return null;
    const parsed = aliasSchema.safeParse(await response.json());
    if (!parsed.success) throw new LineFailure("LINE_PROVIDER_PERMANENT");
    return parsed.data.richMenuId;
  }

  async setDefaultMenu(richMenuId: string): Promise<void> {
    const response = await this.request(`/v2/bot/user/all/richmenu/${encodeURIComponent(richMenuId)}`, { method: "POST" });
    if (!response.ok) throw new LineFailure("LINE_PROVIDER_PERMANENT");
  }

  async getDefaultMenu(): Promise<string | null> {
    const response = await this.request("/v2/bot/user/all/richmenu");
    if (response.status === 404) return null;
    const parsed = currentMenuSchema.safeParse(await response.json());
    if (!parsed.success) throw new LineFailure("LINE_PROVIDER_PERMANENT");
    return parsed.data.richMenuId;
  }

  async linkUserMenu(lineUserId: string, richMenuId: string): Promise<void> {
    const response = await this.request(`/v2/bot/user/${encodeURIComponent(lineUserId)}/richmenu/${encodeURIComponent(richMenuId)}`, { method: "POST" });
    if (!response.ok) throw new LineFailure("LINE_PROVIDER_PERMANENT");
  }

  async getUserMenu(lineUserId: string): Promise<string | null> {
    const response = await this.request(`/v2/bot/user/${encodeURIComponent(lineUserId)}/richmenu`);
    if (response.status === 404) return null;
    const parsed = currentMenuSchema.safeParse(await response.json());
    if (!parsed.success) throw new LineFailure("LINE_PROVIDER_PERMANENT");
    return parsed.data.richMenuId;
  }

  async unlinkUserMenu(lineUserId: string): Promise<void> {
    const response = await this.request(`/v2/bot/user/${encodeURIComponent(lineUserId)}/richmenu`, { method: "DELETE" });
    if (!response.ok && response.status !== 404) throw new LineFailure("LINE_PROVIDER_PERMANENT");
  }
}

export type { LineMenuDefinition };
