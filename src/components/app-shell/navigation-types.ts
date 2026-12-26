import type { CustomerMenuId } from "./customer-navigation";
import type { PendingAction } from "@/components/ui/action-required-dot";

export type ApplicationWorkspaceContext = "personal" | "work";

/**
 * UI-4 task categories; `navigation-sections.ts` owns their fixed order and Thai labels.
 * Personal: `primary` (bottom menu) and `top-menu` hold the customer menus (`customer-navigation.ts`), then
 * `services-knowledge`. Work: `home` to `governance`. Both end with `account`.
 */
export type NavigationSectionId =
  | "primary"
  | "top-menu"
  | "services-knowledge"
  | "home"
  | "care"
  | "review-queue"
  | "reports-info"
  | "administration"
  | "governance"
  | "account";

export type ApplicationNavigationItem = {
  href: string;
  label: string;
  match: "exact" | "prefix";
  prefetch?: boolean;
  badgeCount?: number;
  pendingAction?: PendingAction;
  /** Creates something instead of opening a place: the sidebar shows it as a button and it is never the current menu. */
  kind?: "action";
  /** UI-01: set on customer menu items only; their icon and mobile tab follow the menu entry, not the href. */
  menuId?: CustomerMenuId;
};

export type ApplicationNavigationGroup = {
  id: NavigationSectionId;
  label: string | null;
  items: readonly ApplicationNavigationItem[];
  workspace?: ApplicationWorkspaceContext | "all";
};
