/**
 * Header tile and artwork squares shared by the headers and their skeletons, so a streamed header keeps the same
 * geometry. The artwork's intrinsic `size` is its largest displayed size; the classes pick the size per breakpoint.
 */
export const HOME_HERO_ARTWORK = { tileClassName: "size-15 shrink-0 sm:size-16", className: "size-10.5 sm:size-11", size: 44 } as const;
export const PAGE_HEADER_ARTWORK = { tileClassName: "size-13 shrink-0 lg:size-14", className: "size-9 lg:size-10", size: 40 } as const;
/** A `PageHeader` without artwork: a 24px line glyph on a smaller tile. */
export const PAGE_HEADER_GLYPH_TILE = { tileClassName: "size-11 shrink-0 lg:size-12", className: "text-brand [&>svg]:size-6" } as const;
