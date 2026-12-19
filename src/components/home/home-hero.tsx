import Link from "next/link";

import { CanonicalArtwork } from "@/components/artwork/canonical-artwork";
import { HOME_HERO_ARTWORK } from "@/components/artwork/header-artwork-size";
import { classNames } from "@/components/ui/class-names";
import { ChevronGlyph } from "@/components/ui/glyphs";
import { HeaderBackdrop, HeaderTile } from "@/components/ui/header-depth";
import { PersonNameText } from "@/components/ui/person-name-text";
import type { ArtworkKey } from "@/lib/artwork/registry";

import { HomeHospitalSubtitle, isSwitchableHomeHospital, type HomeHospitalProps } from "./home-hospital-chip";
import { HomeHospitalSwitcher } from "./home-hospital-switcher";

export type HomeAppointment = {
  href: string;
  scheduledAt: Date;
};

const appointmentTime = new Intl.DateTimeFormat("th-TH", {
  dateStyle: "long",
  timeStyle: "short",
  timeZone: "Asia/Bangkok",
});

const appointmentDate = new Intl.DateTimeFormat("th-TH", {
  day: "numeric",
  month: "short",
  timeZone: "Asia/Bangkok",
});

/** The short Thai date of the hero's date tile, e.g. "3 ธ.ค.". */
export function formatHomeAppointmentShortDate(scheduledAt: Date): string {
  return appointmentDate.format(scheduledAt);
}

export function HomeHero({
  artwork,
  children,
  headingId,
  hospital,
  name,
  title,
}: {
  /** Decorative workspace identity beside the title; omit it to keep the original hero (Platform governance). */
  artwork?: ArtworkKey;
  children?: React.ReactNode;
  headingId: string;
  /** The current Hospital: the heading's subtitle, or a switch row of its own when there are several. */
  hospital: HomeHospitalProps;
  /** A person's name after the greeting (`title, name`); its parts never break inside a word (DESIGN.md Typography). */
  name?: string | null;
  title: string;
}): React.JSX.Element {
  const personName = name?.trim() ? name : null;
  const switchable = isSwitchableHomeHospital(hospital);
  // No text-balance: balancing moves the break toward the middle, i.e. into the name. break-words stays as the
  // overflow fallback for a single part wider than the column.
  const heading = (
    <div className={classNames("min-w-0 space-y-0.5", artwork ? "flex-1" : undefined)}>
      <h1 className="break-words text-2xl font-bold leading-tight tracking-[-0.03em] text-brand-deep sm:text-3xl lg:text-2xl" id={headingId}>
        {title}
        {personName ? <>, <PersonNameText name={personName} /></> : null}
      </h1>
      {switchable ? null : <HomeHospitalSubtitle {...hospital} />}
    </div>
  );

  return (
    <section aria-labelledby={headingId} className="relative min-w-0 rounded-[16px] border border-header-border bg-header-surface p-5 sm:p-7 lg:px-6 lg:py-5">
      <HeaderBackdrop />
      {/* lg+: title and Hospital switcher share one row so the menu starts above the fold (UI-4.1). */}
      <div className="relative min-w-0 lg:flex lg:flex-wrap lg:items-center lg:justify-between lg:gap-x-6 lg:gap-y-2">
        {artwork ? (
          // The artwork joins the heading column only; the switcher keeps its own line below lg and its own slot from lg.
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            <HeaderTile className={HOME_HERO_ARTWORK.tileClassName}>
              <CanonicalArtwork artwork={artwork} className={HOME_HERO_ARTWORK.className} size={HOME_HERO_ARTWORK.size} />
            </HeaderTile>
            {heading}
          </div>
        ) : heading}
        {switchable ? (
          <div className="mt-2.5 border-t border-header-border pt-2.5 lg:mt-0 lg:w-full lg:max-w-md lg:border-t-0 lg:pt-0">
            <HomeHospitalSwitcher {...hospital} />
          </div>
        ) : null}
      </div>
      <div className="relative">{children}</div>
    </section>
  );
}

export function HomeHeroCard({
  children,
  heading,
  headingId,
}: {
  children: React.ReactNode;
  heading: string;
  headingId: string;
}): React.JSX.Element {
  return (
    <article aria-labelledby={headingId} className="mt-5 rounded-control bg-surface p-4 shadow-surface lg:mt-4 lg:flex lg:min-w-0 lg:items-center lg:gap-4 lg:px-4 lg:py-3">
      <h2 className="text-sm font-semibold text-text-muted lg:shrink-0" id={headingId}>{heading}</h2>
      <div className="min-w-0 lg:flex-1">{children}</div>
    </article>
  );
}

function AppointmentDetails({ href, scheduledAt }: HomeAppointment): React.JSX.Element {
  const dateParts = appointmentDate.formatToParts(scheduledAt);

  return (
    <div className="mt-2 flex min-w-0 flex-wrap items-center gap-3 lg:mt-0">
      <div aria-hidden="true" className="flex min-h-[60px] w-14 shrink-0 flex-col items-center justify-center rounded-[10px] border border-border bg-canvas text-brand-strong">
        <span className="text-xs font-semibold">{dateParts.find(({ type }) => type === "month")?.value}</span>
        <span className="text-[22px] font-bold leading-tight">{dateParts.find(({ type }) => type === "day")?.value}</span>
      </div>
      <div className="flex min-w-0 flex-[1_1_10rem] flex-wrap items-center justify-between gap-x-4">
        <time className="break-words text-sm leading-6 text-header-muted" dateTime={scheduledAt.toISOString()}>
          {appointmentTime.format(scheduledAt)}
        </time>
        <Link
          className="inline-flex min-h-11 items-center gap-1 rounded-control font-semibold text-brand-strong no-underline hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
          href={href}
          prefetch={false}
        >
          ดูรายละเอียดนัด
          <ChevronGlyph direction="right" className="size-4 shrink-0" />
        </Link>
      </div>
    </div>
  );
}

export function HomeNextAppointment({
  nextAppointment,
}: {
  /** `"UNAVAILABLE"` when the appointment could not be loaded; the rest of the home still renders. */
  nextAppointment: HomeAppointment | null | "UNAVAILABLE";
}): React.JSX.Element {
  return (
    <HomeHeroCard heading="นัดถัดไป" headingId="personal-next-appointment-heading">
      {nextAppointment === "UNAVAILABLE" ? (
        <p className="mt-2 text-sm leading-6 text-header-muted lg:mt-0">ยังโหลดนัดหมายไม่ได้</p>
      ) : nextAppointment ? (
        <AppointmentDetails {...nextAppointment} />
      ) : (
        <p className="mt-2 text-sm leading-6 text-header-muted lg:mt-0">ยังไม่มีนัดหมาย</p>
      )}
    </HomeHeroCard>
  );
}
