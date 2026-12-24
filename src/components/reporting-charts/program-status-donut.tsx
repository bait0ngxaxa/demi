"use client";

import type { ReactNode } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer } from "recharts";

import { PATIENT_PROGRAM_CARE_ENDED_LABEL } from "@/modules/patient-program/domain/patient-program-display-state";

import { countValue, formatReportingCount, type ReportingChartCategory } from "./chart-value";
import { ReportingChartFrame } from "./reporting-chart-frame";

const DONUT_HEIGHT = 208;

const PROGRAM_STATUS_SLICES = [
  { key: "ACTIVE", label: "โปรแกรมที่กำลังดำเนินอยู่", fill: "var(--brand)" },
  { key: "COMPLETED", label: "โปรแกรมที่สิ้นสุดแล้ว", fill: "var(--brand-muted)" },
  { key: "CARE_ENDED", label: PATIENT_PROGRAM_CARE_ENDED_LABEL, fill: "var(--line-strong)" },
] as const;

/**
 * ACTIVE / COMPLETED Program counts of the full report cohort, plus the Programs that the end of care closed when
 * the cohort includes ended care (ADR-0045). Status is lifecycle, not a clinical outcome.
 */
export function ProgramStatusDonut({
  headingId,
  active,
  completed,
  careEnded,
  description,
  hrefs,
}: {
  headingId: string;
  active: number;
  completed: number;
  /** Omitted when the cohort holds no ended care: no third slice or row. */
  careEnded?: number;
  description?: ReactNode;
  /** Existing authorized status filters, when the page offers them. */
  hrefs?: { active: string; completed: string; careEnded?: string };
}): React.JSX.Element {
  const values = { ACTIVE: active, COMPLETED: completed, CARE_ENDED: careEnded ?? 0 } as const;
  const links = { ACTIVE: hrefs?.active, COMPLETED: hrefs?.completed, CARE_ENDED: hrefs?.careEnded } as const;
  const slices = PROGRAM_STATUS_SLICES
    .filter(({ key }) => key !== "CARE_ENDED" || careEnded !== undefined)
    .map((slice) => ({ ...slice, value: values[slice.key] }));
  const total = slices.reduce((sum, { value }) => sum + value, 0);
  const categories: readonly ReportingChartCategory[] = slices.map((slice) => ({
    key: slice.key,
    axisLabel: slice.label,
    label: slice.label,
    value: countValue(slice.value),
    href: links[slice.key],
    swatch: slice.fill,
  }));

  return (
    <ReportingChartFrame
      categories={categories}
      chart={(
        <div className="relative">
          <ResponsiveContainer height={DONUT_HEIGHT} minWidth={0} width="100%">
            <PieChart accessibilityLayer={false}>
              <Pie
                data={slices}
                dataKey="value"
                innerRadius="64%"
                isAnimationActive={false}
                nameKey="label"
                outerRadius="92%"
                paddingAngle={slices.filter(({ value }) => value > 0).length > 1 ? 2 : 0}
                stroke="var(--surface)"
                strokeWidth={2}
              >
                {slices.map((slice) => <Cell fill={slice.fill} key={slice.key} />)}
              </Pie>
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-2xl font-semibold tabular-nums text-text">{formatReportingCount(total)}</span>
            <span className="text-xs text-text-muted">โปรแกรมทั้งหมด</span>
          </div>
        </div>
      )}
      description={description ?? "สถานะโปรแกรมบอกว่ากำลังดำเนินอยู่หรือสิ้นสุดแล้ว ไม่ได้บอกผลหรือความสำเร็จทางการรักษา"}
      headingId={headingId}
      listLabel="จำนวนโปรแกรมแยกตามสถานะ"
      message={total === 0 ? "ยังไม่มีโปรแกรมในชุดข้อมูลนี้" : undefined}
      title="สถานะโปรแกรม"
    />
  );
}
