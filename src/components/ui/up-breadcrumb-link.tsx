"use client";

import type { MouseEventHandler } from "react";
import Link from "next/link";

import { useMobileScreen } from "@/components/app-shell/mobile-screen-provider";
import { useUpNavigation } from "@/components/app-shell/use-back-navigation";

type UpBreadcrumbLinkProps = {
  className: string;
  href: string;
  label: string;
  onBreadcrumbClick?: MouseEventHandler<HTMLAnchorElement>;
};

/**
 * The last linked breadcrumb of a page without `back`: from lg it is the Up target, so it goes back to the list with its
 * filters like the mobile top bar does (ADR-0036). Root screens and renders outside the shell keep a plain link, and
 * need no router.
 */
export function UpBreadcrumbLink(props: UpBreadcrumbLinkProps): React.JSX.Element {
  const { kind } = useMobileScreen();
  if (kind !== "root") return <UpLink {...props} />;
  const { className, href, label, onBreadcrumbClick } = props;
  return <Link className={className} href={href} onClick={onBreadcrumbClick}>{label}</Link>;
}

function UpLink({ className, href, label, onBreadcrumbClick }: UpBreadcrumbLinkProps): React.JSX.Element {
  const { onClick, dialog } = useUpNavigation(href, onBreadcrumbClick);
  return (
    <>
      <Link className={className} data-up-navigation="" href={href} onClick={onClick}>{label}</Link>
      {dialog}
    </>
  );
}
