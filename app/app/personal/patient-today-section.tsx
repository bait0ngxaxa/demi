import { MobileNavigationGlyph } from "@/components/app-shell/mobile-navigation-glyph";
import { formatHomeAppointmentShortDate } from "@/components/home/home-hero";
import { ListRow, ListSection } from "@/components/ui/list-row";
import type { NextMedicationDoseToday } from "@/modules/medications/domain/medication-next-dose";
import { serviceProgressHref } from "@/modules/patient-self/presentation/service-progress-card";
import type { ServiceProgress } from "@/modules/patient-self/services/patient-service-progress-query-service";

export type PatientTodayAppointment = { href: string; scheduledAt: Date; needsAcknowledgement?: boolean };

/** `"UNAVAILABLE"` means that source failed to load; `null` means it loaded with nothing for today. */
type TodaySource<T> = T | null | "UNAVAILABLE";

function ServiceProgressRow({ progress }: { progress: ServiceProgress }): React.JSX.Element {
  const round = progress.currentRound;
  const href = serviceProgressHref(progress.relationshipId);
  const leading = <MobileNavigationGlyph icon="care" />;
  if (round && round.selfRecordable.length > 0) {
    return (
      <ListRow
        href={href}
        leading={leading}
        meta={`เหลือ ${round.selfRecordable.length} รายการที่บันทึกเองได้`}
        title={`บันทึกรายการของครั้งที่ ${round.number}`}
        tone="brand"
      />
    );
  }
  // Nothing to record: the row stays as the home shortcut to the Patient's own progress (2026-10-29).
  return round
    ? <ListRow href={href} leading={leading} meta={progress.stageLabel} title={`บริการครั้งที่ ${round.number} · ${round.title}`} tone="neutral" />
    : <ListRow href={href} leading={leading} title={progress.stageLabel} tone="neutral" />;
}

/**
 * DESIGN.md Home "สิ่งที่ต้องทำวันนี้": one list right under the hero, rows in a fixed order and each only when it
 * applies. Hidden when every source loaded and nothing applies; a failed source adds one muted line instead.
 */
export function PatientTodaySection({
  nextAppointment,
  serviceProgress,
  nextMedicationDose,
}: {
  nextAppointment: TodaySource<PatientTodayAppointment>;
  serviceProgress: TodaySource<ServiceProgress>;
  nextMedicationDose: TodaySource<NextMedicationDoseToday>;
}): React.JSX.Element | null {
  const failed = [nextAppointment, serviceProgress, nextMedicationDose].includes("UNAVAILABLE");
  const appointment = nextAppointment !== "UNAVAILABLE" && nextAppointment?.needsAcknowledgement ? nextAppointment : null;
  const progress = serviceProgress !== "UNAVAILABLE" && serviceProgress?.programId ? serviceProgress : null;
  const dose = nextMedicationDose !== "UNAVAILABLE" ? nextMedicationDose : null;
  if (!failed && !appointment && !progress && !dose) return null;

  return (
    <ListSection className="mt-6" title="สิ่งที่ต้องทำวันนี้" titleId="personal-home-today-heading">
      {appointment ? (
        <ListRow
          href={appointment.href}
          leading={<MobileNavigationGlyph icon="appointments" />}
          meta="ยังไม่ได้รับทราบ"
          title={`รับทราบนัดหมาย ${formatHomeAppointmentShortDate(appointment.scheduledAt)}`}
          tone="warning"
        />
      ) : null}
      {progress ? <ServiceProgressRow progress={progress} /> : null}
      {dose ? (
        <ListRow
          href="/app/personal/medications"
          leading={<MobileNavigationGlyph icon="medications" />}
          meta={`${dose.count} รายการ`}
          title={`ยามื้อถัดไป ${dose.localTime}`}
          tone="info"
        />
      ) : null}
      {failed ? <li className="px-4 py-3 text-sm leading-6 text-text-muted">บางรายการยังโหลดไม่ได้</li> : null}
    </ListSection>
  );
}
