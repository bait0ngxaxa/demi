# Report template v2 — PR1 handoff (layout, outcome, split days)

- Date: 2026-12-11 (Asia/Bangkok)
- Branch: `feat/report-template-v2`
- Decisions: [WB_ALIGNMENT_DECISIONS.md — Report template v2](../requirements/WB_ALIGNMENT_DECISIONS.md#report-template-v2-2026-12-11) (V2-D1..D9)
- Template: `docs/Dashboard App Demi.xlsx` = the Product Owner's `Dashboard_App_Demi2.xlsx`, sha256 `d2419a914d9d682779a6bea32eca63aeb7fc3690e83566ecbaeba6930bca5a28`. It is committed together with the code that fills it; v1 was `f70b4fc4…`.

## What changed

- **Outcome (V2-D2).** `followupAchievementOutcome` and `FOLLOWUP_OUTCOME_LABELS` in `src/modules/followups/domain/followup-achievement.ts` band the exact BR-04 ratio: `< 0.5` ปรับปรุง, `< 0.8` ปานกลาง, otherwise ดีมาก; null without a computable achievement. The app shows “ผลลัพธ์ …” next to the rate (shared `followupAchievementLine`, staff round page, patient care, hospital report workspace). The workspace no longer shows “ผลลัพธ์ที่ได้: ไม่มีแหล่งข้อมูลในระบบ”; `HospitalReportProgramRow.unavailable` is removed.
- **Report Follow-up row.** `HospitalReportFollowup` gains `planReviewed` (V2-D4) and `achievedDaysByCategory { food, exercise }` (V2-D3), built in `toFollowup` of `hospital-report-query-service.ts`. The query also selects `followedPlan`, `reflectionNote` and `sourceGoalPlanId`; the reflection text is reduced to a boolean and never leaves the query service.
- **ทบทวนแผน rule, shared.** `followupReviewedPlan` in `src/modules/patient-program-rounds/domain/round-steps.ts` is now the single rule for the round page's HEALTH_PLAN_REVIEW step and for the report. It is the current code rule: linked to the source Goal Plan and R2-F answered (ทำตามแผนได้/ไม่ได้ + non-blank “เกิดอะไรขึ้นบ้าง?”); Follow-ups recorded before R2 keep D5 (“ปรับแผน” answered). The PR1 prompt described only D5; the code rule was reused unchanged, as the prompt asks.
- **Service sheet writer.** `hospital-report-workbook-service.ts` replaces the 8-column offset arithmetic (`serviceFollowupBaseColumn`, `SERVICE_FOLLOWUP_OUTCOME_OFFSET`) with explicit maps: `SERVICE_ROUND_ONE_COLUMNS`, `SERVICE_ROUND_TWO_COLUMNS`, `SERVICE_DREAM_CARD_COLUMN`, `SERVICE_ROUND_FOUR_HEALTH_CHOICE_COLUMNS` and `SERVICE_FOLLOWUP_COLUMNS` (Follow-up 1–4). Template width 65 → 78 (`SERVICE_TEMPLATE_WIDTH`); round report columns start at CA (79); the network “หน่วยบริการ” column moves to CJ (88). The Dashboard sheet is unchanged.
- **Removed (V2-D6).** `REDUCE_MEAL_ACTIVITY_CODE`, `GOAL_TARGET_MINUTES_UNIT`, `weeklyExerciseMinutes`.
- **คำอธิบาย (V2-D7).** The never-filled list is DM / Pre-DM plus `SERVICE_NO_SOURCE_COLUMNS` (W, X, Y, Z, AA, AB, AC, BF, BG, BH), derived from the writer's constants. ผลลัพธ์ที่ได้ is no longer listed.
- **Extra Follow-up text.** `extraFollowupLine` adds “ผลลัพธ์ …”.
- **Coverage registry.** `HOSPITAL_REPORT_UNAVAILABLE_FIELDS.outcome` is `DERIVED_V2_D2`; new `achievedDaysByCategory`, `planReview` and the three PR2 `SOURCE_MISSING` entries.

## Column map — รายงานการจัดบริการ (data from row 9)

Pair columns: the first holds ✓ for ทำ/มี/ปรับ, the next for ไม่ทำ/ไม่มี/ไม่ปรับ; an unknown answer leaves both empty.

| Round | Columns | Field | Source |
| --- | --- | --- | --- |
| — | A–R | identity, Before, After, Follow-ups > 70% | unchanged |
| 1 | S–T | กราฟวัดลอยจม | Service 1 presence (BR-02) |
| 1 | U–V | ตารางกิจวัตร | Service 1 presence (BR-02) |
| 1 | W–Y | ทางเลือกสุขภาพ A/B/C | empty (PR2) |
| 1 | Z–AA | เป้าหมายสุขภาพเล็กๆ | empty (PR2) |
| 2 | AB–AC | ปรับแผนใหม่ | empty (PR2) |
| 2 | AD–AE, AF | เป้าหมายอาหาร มี/ไม่มี, มื้อ/สัปดาห์ | first Goal Plan FOOD items, max targetDays |
| 2 | AG–AH, AI | เป้าหมายออกกำลัง มี/ไม่มี, วัน/สัปดาห์ | first Goal Plan EXERCISE items, max targetDays |
| 3 | AJ | วันที่ติดตาม | Follow-up 1 (BR-01) |
| 3 | AK–AL | ทบทวนแผน | `planReviewed` (V2-D4) |
| 3 | AM–AN | มีอุปสรรค | `hasObstacle` |
| 3 | AO–AP | ความฝันของฉัน | dream-card presence (V2-D5), first row only |
| 3 | AQ / AR | วันที่ทำได้ อาหาร / ออกกำลังกาย | `achievedDaysByCategory` (V2-D3) |
| 3 | AS / AT | อัตรา / ผลลัพธ์ | BR-04 / V2-D2 |
| 4 | AU, AV–AW, AX, AY, AZ, BA, BB–BC, BD–BE | date, ทบทวนแผน, days food/exercise, rate, outcome, ปรับแผนใหม่, อุปสรรค | Follow-up 2 |
| 4 | BF–BH | ทางเลือกสุขภาพ A/B/C | empty (PR2) |
| 5 | BI, BJ, BK, BL, BM, BN–BO, BP–BQ | date, days food/exercise, rate, outcome, ปรับแผนใหม่, อุปสรรค | Follow-up 3 |
| 6 | BR, BS, BT, BU, BV, BW–BX, BY–BZ | same as round 5 | Follow-up 4 |
| — | CA–CI | round report columns (ครั้งเพิ่มเติม, ครั้งที่ 1–6, extra rounds, extra Follow-ups) | unchanged content |
| — | CJ | หน่วยบริการ (network export only) | ADR-0025 |

Continuation rows and four Follow-ups per row are unchanged. AS-D3 / V2-D9: a completed round 3–6 without its Follow-up leaves every Follow-up-derived cell of its block empty; ความฝันของฉัน and ทางเลือกสุขภาพ are not cleared. Native notes below the grid: `AJ31` (หมายเหตุ) and `AJ37`.

## What PR2 must add

Definitions first (customer / Product Owner; do not invent), then sources and writers:

1. **ทางเลือกสุขภาพ A / B / C** — round 1 (W–Y) and round 4 (BF–BH): what A, B and C mean and where they are recorded.
2. **เป้าหมายสุขภาพเล็กๆ ทำ/ไม่ทำ** — round 1 (Z–AA): what counts as ทำ.
3. **ปรับแผนใหม่ ปรับ/ไม่ปรับ of round 2** — AB–AC: meaning before any Follow-up exists.

For each: write the cells through the existing column constants, remove the columns from `SERVICE_NO_SOURCE_COLUMNS` (the คำอธิบาย list follows), update the coverage registry entry, the golden contract (`SERVICE_NO_SOURCE_COLUMNS` and the status counts) and the e2e row in `tests/integration/report-pipeline-e2e.integration.test.ts`.
