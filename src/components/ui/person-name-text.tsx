import { Fragment } from "react";

/** The whitespace-separated parts of a person's name (title, given name, family name), empty parts dropped. */
export function splitPersonName(name: string): string[] {
  return name.split(/\s+/u).filter(Boolean);
}

/**
 * DESIGN.md Typography, person names: a name never breaks inside a word. Thai has no spaces between words, so the
 * browser breaks it by dictionary and cuts a personal name at a syllable ("สุร|ชัย"). Each part is an inline-block,
 * which moves to the next line whole when it fits and wraps inside only when it alone is wider than the line.
 * Parts are joined by plain spaces, so the text and its accessible name stay the original name.
 */
export function PersonNameText({ name }: { name: string }): React.JSX.Element | null {
  const parts = splitPersonName(name);
  if (parts.length === 0) return null;

  return (
    <>
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index > 0 ? " " : null}
          <span className="inline-block max-w-full break-words" data-person-name-part="">{part}</span>
        </Fragment>
      ))}
    </>
  );
}
