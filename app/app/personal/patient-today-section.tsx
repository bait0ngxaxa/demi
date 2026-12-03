import { MobileNavigationGlyph } from "@/components/app-shell/mobile-navigation-glyph";
import { formatHomeAppointmentShortDate } from "@/components/home/home-hero";
import { ListRow, ListSection } from "@/components/ui/list-row";
import type { NextMedicationDoseToday } from "@/modules/medications/domain/medication-next-dose";

export type PatientTodayAppointment = { href: string; scheduledAt: Date; needsAcknowledgement?: boolean };

/** `"UNAVAILABLE"` means that source failed to load; `null` means it loaded with nothing for today. */
type TodaySource<T> = T | null | "UNAVAILABLE";

/**
 * DESIGN.md Home "สิ่งที่ต้องทำวันนี้": one list right under the hero, rows in a fixed order and each only when it
 * applies. Hidden when every source loaded and nothing applies; a failed source adds one muted line instead.
 */
export function PatientTodaySection({
  nextAppointment,
  nextMedicationDose,
}: {
  nextAppointment: TodaySource<PatientTodayAppointment>;
  nextMedicationDose: TodaySource<NextMedicationDoseToday>;
}): React.JSX.Element | null {
  const failed = nextAppointment === "UNAVAILABLE" || nextMedicationDose === "UNAVAILABLE";
  const appointment = nextAppointment !== "UNAVAILABLE" && nextAppointment?.needsAcknowledgement ? nextAppointment : null;
  const dose = nextMedicationDose !== "UNAVAILABLE" ? nextMedicationDose : null;
  if (!failed && !appointment && !dose) return null;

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
