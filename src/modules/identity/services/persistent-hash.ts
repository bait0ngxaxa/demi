import "server-only";

import { createHmac } from "node:crypto";

import { getIdentityHashWrapKeys, getServerEnv } from "@/lib/env/server";

/**
 * ADR-0046: the only code that computes a hash under IDENTITY_HASH_SECRET and its wrap keys. These hashes are stored and
 * looked up for ever, so the messages of the callers must never change either.
 *
 *   h1 = HMAC-SHA256(IDENTITY_HASH_SECRET, message)
 *   hn = HMAC-SHA256(Kn, "demi.identity-hash.wrap.v1\0" + hex(hn-1))      n = 2, 3, …
 *
 * A stored hash can be wrapped once more without its message. That is how a new key is added
 * (`identity-hash-rotation-service.ts`). Every parameter `layers` defaults to all configured layers.
 */
const WRAP_PREFIX = "demi.identity-hash.wrap.v1\u0000";

function hmac(key: string | Buffer, message: string): string {
  return createHmac("sha256", key).update(message, "utf8").digest("hex");
}

/** The key of every layer, innermost first. */
function layerKeys(layers?: number): readonly (string | Buffer)[] {
  const keys = [getServerEnv().IDENTITY_HASH_SECRET, ...getIdentityHashWrapKeys()];
  if (layers === undefined) return keys;
  if (!Number.isInteger(layers) || layers < 1 || layers > keys.length) {
    throw new Error("The requested identity hash layer is not configured");
  }
  return keys.slice(0, layers);
}

export function persistentHashLayers(): number {
  return layerKeys().length;
}

export function persistentHash(message: string, layers?: number): string {
  const [first, ...wraps] = layerKeys(layers);
  return wraps.reduce<string>((hash, key) => hmac(key, WRAP_PREFIX + hash), hmac(first, message));
}

/** One stored hash of all layers but the outermost, brought to all layers. */
export function wrapPersistentHash(hash: string): string {
  const keys = layerKeys();
  if (keys.length < 2) throw new Error("There is no identity hash wrap key to apply");
  return hmac(keys[keys.length - 1], WRAP_PREFIX + hash);
}

/** Identifies the outermost key: one HMAC under that key alone. */
export function persistentHashKeyId(message: string, layers?: number): string {
  const keys = layerKeys(layers);
  return hmac(keys[keys.length - 1], message);
}
