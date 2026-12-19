# HOSPITAL-SUBTITLE-A: Hospital name as the heading's subtitle — handoff

- Branch `feat/hospital-subtitle-a`, baseline `73efd401` (#119)
- Scope: presentation only. Routes, query params, field names, server code and who sees which Hospital are unchanged.

## Problem

The current Hospital was a white 13px pill on the green header panel. It read as a button but could not be tapped. With several Hospitals, the native select cut a long Thai name on one line and needed a second tap on "เปลี่ยน".

## Decisions (customer, option A, 2026-12-19)

| ID | Decision | Where |
| --- | --- | --- |
| SUB-D1 | One Hospital is unboxed subtitle text under the `<h1>`, in the heading's column | `HomeHospitalSubtitle`, `HomeHospitalName` |
| SUB-D2 | No Hospital or system scope keeps its muted text in the same position | `HomeHospitalSubtitle` |
| SUB-D3 | Two or more: a label-style row that wraps, under a transparent native select that submits on change | `HomeHospitalSwitcher` |
| SUB-D4 | `HomeHero` takes `hospital` instead of `chip`; the "two or more" rule lives only in `isSwitchableHomeHospital` | `home-hero.tsx`, `home-hospital-chip.tsx` |
| SUB-D5 | Out of scope: routes, server actions, artwork, `PageHeader` layout, other copy and chips | — |

## Behaviour worth knowing

- The visible name changes as soon as a Hospital is chosen. After that the URL decides: any navigation, including Back, resets it to the Hospital the server rendered. The select is not remounted, so keyboard focus stays on it.
- Choosing submits at once. On platforms where arrow keys change a closed select (Windows), each arrow press is a choice and navigates; opening the list first (Alt+Down or Space) avoids that.
- Without JavaScript the row still opens the picker and a "เปลี่ยน" button submits it, but the visible name does not change until the page reloads.
- In `PageHeader` the subtitle keeps that component's existing 12px `context` spacing and starts at the panel edge, because `PageHeader` is unchanged. The 2px gap applies to `HomeHero`.
- `HomeHeroSkeleton` shows the subtitle in place of the old pill, so loading matches the most common result.

## Files

- `src/components/home/`: `home-hospital-chip.tsx`, `home-hospital-name.tsx` (new), `home-hospital-switcher.tsx` (new, client), `home-hero.tsx`
- `src/components/ui/loading-skeletons.tsx`
- `app/app/page.tsx`, `app/app/personal/patient-personal-home.tsx`. ข้อมูลสุขภาพ and บริการ keep their `HomeHospitalChip` calls.
- `DESIGN.md`, `docs/design/visual-identity.md`

## Tests

- `home-hospital-chip.test.tsx`: subtitle, empty text, switch row, options and groups, no-JS button, submit on change, Back, focus.
- `home-hero.test.tsx`: subtitle in the heading's column, switch row in its own slot, artwork.
- `app/app/page.test.ts`, `app/app/personal/personal-pages.test.ts`: the focus-ring count also accepts the ring on the row (`has-[select:focus-visible]`).

## Visual check

Desktop Chrome 2x, real components and the app's CSS and font, with sample data in static HTML (not a signed-in session): [360px](../verification/hospital-subtitle-a/phone-360.png), [1280px](../verification/hospital-subtitle-a/desktop-1280.png). The บริการ header is composed with the page's own components; its ขอรับบริการ button is a stand-in.

Measured for every case at both widths: no horizontal overflow, the long name wraps in full (two lines at 360px), the switch row is 48px high, the name does not touch "เปลี่ยน", the select receives a tap at both corners and the centre of the row, and the keyboard focus ring is visible.

**Not checked:** the OS picker on a real phone (Android Chrome, LINE in-app browser).
