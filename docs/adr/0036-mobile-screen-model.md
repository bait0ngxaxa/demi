# ADR-0036: Mobile screen model — root, stack and flow screens

- Status: Accepted (Product Owner decisions MOB-Q1..Q5, 2026-11-29; mobile redesign phase M2)
- Date: 2026-11-30
- Amends: DESIGN.md Navigation "Header (UI-4.1)", "Mobile" and HEADER-A (the mobile breadcrumb back link).
- Does not change: desktop (`lg` and wider), routes, who can open them, data, Server Actions, browser/system back, iOS swipe-back, the Workspace LIFF history handling (`WorkspaceLiffHistory`, `workspace-liff-document`).

## Context

Below `lg`, every app page showed the same chrome: a 72px header with "DEMI" and the workspace, the bottom tabs, and, inside `PageHeader`, the last linked breadcrumb as a back link that scrolled away with the page. Phones lose height to chrome that does not depend on where the person is, the way back disappears on long pages, and forms keep tabs that invite leaving half way.

## Decision

### Screen kinds

`resolveMobileScreenKind(pathname, tabs)` (`src/components/app-shell/mobile-screen-kind.ts`) classifies the current page:

- **root**: `/app`, `/app/personal`, `/app/more`, or a page whose pathname equals the pathname of one of the current workspace's tab hrefs (query ignored).
- **flow**: a pathname whose last segment is `new` or `edit`, or one of `MOBILE_FLOW_ROUTE_PATTERNS` (`/app/personal/password`, `/app/personal/profile/[relationshipId]`, `/app/patients/[relationshipId]/baseline`, and since M5-3 one round's step page `/app/patients/[relationshipId]/programs/[programId]/rounds/[roundNumber]`, whose Close returns to the page that opened it, or else to the patient page (“Up is not system back”), and since M6 the patient's recording page for one step `/app/personal/care/[relationshipId]/programs/[programId]/rounds/[roundNumber]/steps/[stepKey]`, whose Close returns to the services hub or to the patient's rounds page, whichever opened it). Matching is per segment.
- **stack**: every other page.

The flow list has one owner, that constant. `mobile-screen-kind-classification.test.ts` lists every `page.tsx` under `app/app` with its expected kind, resolving roots with the tabs that representative actors really get, so a new page fails until it is classified on purpose; it also fails on a flow pattern that no longer matches a page.

`MobileScreenProvider` (client, in `AppShell`) computes the kind from `usePathname` and the selected workspace's tabs, through the same `useMobileNavigationTabs` hook as the bottom tabs, so SSR and hydration agree. It sets `data-mobile-screen` on the shell root and exposes `useMobileScreen()`.

### Chrome per kind (below `lg`)

| Kind | Top | Bottom tabs |
| --- | --- | --- |
| root | `AppHeader`: "DEMI" and the workspace, 56px (`--app-mobile-bar-height`) | yes |
| stack | `MobileTopBar`: Up ("ย้อนกลับ", chevron) and the title, which appears when the page heading scrolls under the bar | yes |
| flow | `MobileTopBar`: Close ("ปิด", the existing `CloseGlyph`) and the title, always visible | no; content and sticky bars keep only the safe-area inset |

`MobileTopBar` is the first element of `PageHeader`'s output, sticky at the top edge, full-bleed across the main gutter (`--app-main-gutter`). Below `lg`, main drops its top padding on stack and flow screens that render the bar (`:has(.app-mobile-top-bar)`); a stack or flow screen without one keeps its padding plus the status-bar inset, because no root header covers it. These rules do not apply at `lg`+. `--app-sticky-top` follows the 56px bar. `--app-header-height` (72px) keeps sizing the desktop sidebar brand row. `PageHeaderSkeleton` streams a matching bar placeholder. `PageHeader` stays a server component and passes its last linked breadcrumb to the bar.

Screens that replace a page bring the bar too: every `app/app/**/error.tsx` renders `MobileTopBar` (title "ยังไม่สามารถแสดงหน้านี้ได้", no breadcrumb, so Up falls back to the screen's tab or Close to the workspace home) before its existing recovery links, and every `loading.tsx` renders `PageHeaderSkeleton`, `MobileTopBarSkeleton` or a shared skeleton that includes one (root screens use the hero skeleton under the DEMI header). `app/app/mobile-top-bar-coverage.test.tsx` guards both. With no page heading below it, the bar shows its title at once.

Known limitations:

- When a shell notice (password reset, legal re-acceptance, unavailable pending actions) is shown, it sits above the page, and the bar starts below it until it pins on scroll.
- The bar bleeds across the main gutter, but it cannot be wider than `PageHeader`'s parent. Several pages wrap `PageHeader` in a left-aligned `max-w-3xl` (or `max-w-4xl`/`max-w-5xl`) column. On tablets from 768px to 1023px that column is narrower than main, so the bar ends before the right edge. Phones are unaffected, and these wrappers are kept, because widening them would also widen the form content on tablets.
- Browsers without `:has()` (iOS Safari before 15.4, Chromium before 105) keep main's ordinary top padding, so the bar sits below that padding instead of at the top edge. It still pins on scroll.

### Up is not system back

The Up target is `PageHeader`'s last linked breadcrumb; otherwise the screen's tab when that is not the current page; otherwise, for a flow, `/app/personal` or `/app` by workspace; otherwise there is no button. From `lg` there is no bar, so on a page without `back` the last linked breadcrumb itself is the Up control and navigates the same way; the other breadcrumbs, and every breadcrumb on a root screen, stay plain links.

Up must never leave the app, for example after a deep link opened from LINE, and should return to a list with its query, page and scroll. History depth would answer "is there an in-app page behind me", but Next 16 drops custom `history.state` on its own push and replace (it keeps it only when `pushRef.preserveCustomHistoryState` is set), so it cannot be tracked reliably, and this ADR neither reads nor writes `history.state`.

Instead `up-navigation.ts` keeps one per-document record of the last in-app link click (`fromHref`, `toHref`), filled by a capture-phase `click` listener for same-origin `<a href>` under `/app` (primary button, no modifier, no `target`, no `download`). It is confirmed when the route becomes `toHref` and forgotten on `popstate` or any other route change. `navigateUp` calls `router.back()` only when the confirmed click produced the current URL and came from the Up target's pathname; in every other case it calls `router.push(target)`. So after a reload, a direct link or a tab change inside the page, the plain list opens. This is accepted: list addresses are not stored, because they can hold a name.

**The page that opened this one (Product Owner, 2026-12-30; replaces R2 of MOB-M5-3, where Close on a round returned to the rounds list).** Staff reach a round from "จัดบริการ" in one click, so one breadcrumb at a time is not the way back. A page that passes `back={{ fallbackHref, fallbackLabel }}` to `PageHeader` (the patient page and its profile, the rounds page, the Program page and its report, a round, the Baseline, and the details of an appointment, a Goal Plan, a Follow-up and a screening) uses its opener as the target instead of the breadcrumb, with its filters and page number, at every width. When the opener is unknown (direct link, LINE, reload, new tab) the target is the fallback: the patient page, and from there the patient list; the history list of a record; the Program page of its report; `/app/appointments` for a person who may see only that appointment. Finishing a round goes to the same target.

The patient's and family's own pages follow the same rule since phase 3: the rounds page, the Program page, "ประวัติการรับบริการ", one Hospital's appointment history, and the details of a Goal Plan, a Follow-up and an appointment, the family's appointment included. Their fallbacks are "บริการ" for the same relationship (rounds tab for the rounds page and the history, follow-ups tab for a Goal Plan and a Follow-up), the history for the Program page, and the appointment hub for an appointment and for one Hospital's history, for the same family member on the family's page. The recording page of one step keeps its own `returnTo`. Measurements, medications and wellness are menus of their own and keep their breadcrumb.

`page-opener.ts` keeps the openers, page pathname → href, fed by the same confirmed link clicks:

- Pages have a rank. The staff pages:

  | Rank | Pages |
  | --- | --- |
  | 0 | the pages that lead into a patient: `/app`, `/app/services`, `/app/patients`, `/app/patients/assigned`, `/app/patients/service-requests`, `/app/appointments`, `/app/hospitals/reporting`, `/app/workforce/osm/[id]`, `/app/users/patient/[id]` |
  | 1 | the patient page |
  | 2 | the rounds page |
  | 3 | the Program page |
  | 4 | one round, the Baseline, the patient's profile and the history lists (appointments, goals, follow-ups, screenings, and the Program's goals and follow-ups) |
  | 5 | one appointment, Goal Plan, Follow-up or screening, and the Program report |

  History lists have a rank only to be an opener; they keep their breadcrumbs. `new` and `edit` pages have no rank and are never an opener.

  The patient's and family's own pages are a second group. A page of one group is never the opener of a page of the other, for a person who is both staff and patient too:

  | Rank | Pages |
  | --- | --- |
  | 0 | `/app/personal`, `/app/personal/care`, `/app/personal/health`, `/app/personal/appointments`, `/app/personal/services`, `/app/family/members/[id]` |
  | 1 | `/app/personal/care/[id]` ("ประวัติการรับบริการ") |
  | 2 | the Program page |
  | 3 | the rounds page, and one Hospital's appointment history (`/app/personal/appointments/[id]`) |
  | 4 | one Goal Plan, Follow-up or appointment, and the family's appointment |

  The recording page of one step has no rank, so leaving it keeps what is stored.
- A click from a lower to a higher rank sets the opener (from rank 1 up, for the same patient or relationship only). Between two rounds of one Program the opener is copied. From one record to another of the same patient (staff rank 5, personal rank 4) it is deleted, so the target uses its fallback. From any other page of the same patient the stored opener stays, and so it does on the same pathname (steps, tabs, filters). From anywhere else it is deleted.
- Back controls, `popstate` and a `router.push` after a save change nothing.
- An opener always ranks below its page, so going back always ends at a rank-0 page or a fallback and cannot loop.

The openers are in memory only, at most 50, and are cleared when the shell unmounts. They are never put in a URL, `sessionStorage`, `localStorage` or `history.state`, because the list's address can hold a patient's name or HN. Losing them on reload is accepted.

**A form that its own page stops rendering after a save must not navigate from its own effect.** The Server Action revalidates the current page, and the new page can arrive without the form before that effect runs, so the save succeeds and the person stays where they are. The result is handled above the form, in a component that stays mounted (`RoundWritesProvider` on the round page: once per result, and not when the person has already opened another step), or the page itself redirects when there is nothing left to do (the reschedule page once its request is answered, the patient's recording page for a recorded step), or the action itself redirects when the page is gone (ending a patient's care, deleting a user).

Up goes through `useMobileNavigationGuard` (`onNavigateAction`), so it confirms first while an action is pending or its outcome is unknown, and it lets a page's `onBreadcrumbClick` exit guard (unsaved content) handle the click first. The control is a link, so the guard receives an anchor and Up works without JavaScript.

Device back and iOS swipe-back stay browser history.

> Note (2026-12-25): the one exception is a live one-time link. While it is shown, the credential hand-off holds one extra history entry with the same URL, so Back asks before the link is lost ([DESIGN.md](../../DESIGN.md) “Credential hand-off”). It does not identify the entry through `history.state`.

### Sheets and action bars (M3, MOB-KIT)

Both build on the screen kinds and on `--app-mobile-bottom-navigation-content-inset`, which this ADR sets per kind:

- **Sheet** (DESIGN.md Dialog): below `sm` a `compact` `ModalDialog` is a bottom sheet in the top layer, so it covers the bar and the tabs on every kind. It clears the bottom safe area and the on-screen keyboard (`--sheet-keyboard-inset` from `visualViewport`). It closes as before (×, Esc, Android back through the native `cancel` event) and never on a backdrop tap. Device back still closes it through `cancel`; the sheet does not touch `history`, in line with "Up is not system back".
- **StickyActionBar** (DESIGN.md Responsive Layout): below `lg` it floats 0.5rem above the content inset, which is above the tabs on stack screens and above the bottom safe area on flow screens, where there are no tabs. `html:has(.app-sticky-action-bar)` adds a matching `scroll-padding-bottom`, so a focused field is not hidden behind the bar; the flow rule restates the safe-area inset because the per-kind inset is set on the shell root, below `<html>`.

## Consequences

- Phones gain 16px on every page and 72px plus the tab bar on flows; the way back stays on screen.
- Classifying a new page is a deliberate, tested step.
- Later phases build on these kinds: M3 adds sheets and sticky action bars (above); steppers and patient-detail tabs follow in M4+.
