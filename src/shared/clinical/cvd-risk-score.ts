import { z } from "zod";

/** Tolerance for comparing a float to its one-decimal rounding. */
const ONE_DECIMAL_EPSILON = 1e-9;

function hasAtMostOneDecimal(value: number): boolean {
  return Math.abs(value * 10 - Math.round(value * 10)) < ONE_DECIMAL_EPSILON;
}

function oneDecimalPercent(message: string) {
  return z
    .number({ error: message })
    .finite()
    .min(0, message)
    .max(100, message)
    .refine(hasAtMostOneDecimal, message);
}

/** A staff-entered percentage 0-100 with at most one decimal (D7 CVD risk, AS-1 round Achieve score). */
export const oneDecimalPercentSchema = oneDecimalPercent("ต้องเป็นร้อยละ 0–100 และมีทศนิยมไม่เกิน 1 ตำแหน่ง");

/** The Thai field-level error for a CVD risk score that `cvdRiskScoreSchema` rejects. */
export const CVD_RISK_SCORE_RANGE_MESSAGE = "CVD risk score ต้องอยู่ระหว่าง 0–100% และมีทศนิยมไม่เกิน 1 ตำแหน่ง";

/**
 * Customer decision D7 (WB-DF-17): CVD risk score entered by staff as a percentage 0-100 with at most
 * one decimal. Optional; no calculation. The range is also a DB CHECK on both owning tables.
 */
export const cvdRiskScoreSchema = oneDecimalPercent(CVD_RISK_SCORE_RANGE_MESSAGE).nullable().optional();
