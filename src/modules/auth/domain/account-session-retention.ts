/**
 * Retention policy of the account session registry (ADR-0042). The only place where its periods and cutoffs are defined.
 *
 * All instants are UTC. A cutoff is `now` minus whole 24-hour days, and "older" is always strict: a value equal to the
 * cutoff is still inside its period. The three periods are separate decisions that currently have the same length.
 * None of them expires, revokes or authorizes a session.
 */
const DAY_MS = 24 * 60 * 60 * 1000;

/** An unrevoked session that DEMI has not observed for longer than this is listed apart. Nothing else changes. */
export const STALE_SESSION_AFTER_DAYS = 90;
/** Device metadata of a session revoked longer ago than this is minimized. The row itself is kept. */
export const REVOKED_SESSION_METADATA_RETENTION_DAYS = 90;
/** A boundary confirmed by the provider longer ago than this is removed. A pending one has no age limit. */
export const CONFIRMED_BOUNDARY_RETENTION_DAYS = 90;

const cutoff = (now: Date, days: number): Date => new Date(now.getTime() - days * DAY_MS);

export const staleSessionCutoff = (now: Date): Date => cutoff(now, STALE_SESSION_AFTER_DAYS);
export const revokedSessionMetadataCutoff = (now: Date): Date => cutoff(now, REVOKED_SESSION_METADATA_RETENTION_DAYS);
export const confirmedBoundaryCutoff = (now: Date): Date => cutoff(now, CONFIRMED_BOUNDARY_RETENTION_DAYS);

/** Strictly before the cutoff. Every retention decision outside SQL goes through this comparison. */
export const isOlderThan = (instant: Date, before: Date): boolean => instant.getTime() < before.getTime();
