/**
 * Header artwork squares shared by the headers and their skeletons, so a streamed header keeps the same geometry.
 * The intrinsic `size` is the largest displayed size; the classes pick the displayed size per breakpoint.
 */
export const HOME_HERO_ARTWORK = { className: "size-12 shrink-0 sm:size-14", size: 56 } as const;
export const PAGE_HEADER_ARTWORK = { className: "size-10 shrink-0 lg:size-12", size: 48 } as const;
