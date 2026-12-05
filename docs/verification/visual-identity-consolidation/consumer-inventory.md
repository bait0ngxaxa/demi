# Phase VI.9 consumer inventory

The [visual identity reference](../../design/visual-identity.md#current-contract-and-contributor-guide) owns the current surface, size and selection policies. This record captures the implementation comparison.

| Surface | Implementation inspected | Contract checked |
| --- | --- | --- |
| LINE Rich Menu | `line-rich-menu-illustrations.ts`, `line-rich-menu-renderer.ts` | The action catalog picks the semantic key. Rendering uses the full SVG and the shared action geometry. The tone table restricts LINE to eleven canonical keys. |
| Home shortcuts and Work tools | `home-artwork.ts`, `home-shortcut-grid.tsx`, `work-home-tool-groups.tsx` | A projected destination supplies artwork after visibility and workspace filtering. The fragment for Hospital contact, history tab and network scope are semantic. |
| Workspace LIFF public entry | `workspace-liff-entry.tsx` | The 40 px neutral mark appears before actor context. Busy and warning indicators remain separate from the mark. |
| HomeHero and PageHeader | `workspace-header-artwork.ts`, `header-artwork-size.ts`, `home-hero.tsx`, `page-header.tsx` | Trusted workspace context picks the Home treatment. Module callers opt in by key and eligible skeletons reserve the same square. |
| Desktop and mobile root brand | `app-sidebar.tsx`, `app-header.tsx` | Both use the Personal workspace rule. The collapsed rail omits the brand mark. |
| Sidebar and bottom tabs | `navigation-artwork.ts`, `navigation-icon.tsx`, `compact-navigation-artwork.tsx` | Both use their existing current state, then select compact artwork by projected href. Glyph fallback and pending placement remain in the existing components. |
| Full and compact assets | `registry.ts`, `compact-registry.ts`, `canonical-artwork.tsx` | Local decorative images carry explicit square dimensions. Full artwork is lazy-loaded. Compact artwork keeps async decode and the 20 px slot. |

The review found no conflicting semantic assignments for shared destinations. Appointment check is a LINE message action and uses the consultation calendar. History uses the separate history calendar even when it opens the appointment hub. Hospital reporting uses the single report. Network reporting uses the report stack on Home and its module landing. The OSM directory uses the assigned-patients identity while the Hospital directory uses its own folder. Self-recorded wellness, health information and Patient services are distinct from operational coordination. The clinical Work hero can distinguish Hospital and OSM context. The Work navigation entry has an ambiguous destination and retains the glyph. Governance stays outside operational artwork.

The matching mappings remain local to their surfaces because their eligibility, inputs and variant requirements differ. Full and compact artwork share the underlying semantic keys.

On the Network reporting page, the desktop sidebar can still mark its existing Hospital reporting entry current. That entry's projected href selects the Hospital compact drawing. The content header identifies Network reporting with its own full drawing, and the Home shortcut retains the network query. The shared section highlight and the page-specific illustration serve different purposes.
