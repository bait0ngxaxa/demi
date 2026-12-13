import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { PersonNameText } from "@/components/ui/person-name-text";

/** The server markup of a person's name as `PersonNameText` renders it, for HTML-string assertions. */
export function personNameMarkup(name: string): string {
  return renderToStaticMarkup(createElement(PersonNameText, { name }));
}
