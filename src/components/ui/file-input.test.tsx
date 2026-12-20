import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { FileInput, fileInputClassName } from "./file-input";

describe("FileInput", () => {
  it("renders a file picker with the shared styling", () => {
    const html = renderToStaticMarkup(<FileInput name="file" />);
    expect(html).toContain('type="file"');
    expect(html).toContain('name="file"');
    expect(html).toContain(`class="${fileInputClassName}"`);
  });

  it("does not let a caller change the type", () => {
    // @ts-expect-error -- FileInput omits `type`; a forced value must still render a file picker.
    const html = renderToStaticMarkup(<FileInput type="text" />);
    expect(html).toContain('type="file"');
    expect(html).not.toContain('type="text"');
  });

  it("adds layout classes to the shared styling", () => {
    const html = renderToStaticMarkup(<FileInput className="mt-2" />);
    expect(html).toContain(`class="${fileInputClassName} mt-2"`);
  });

  it("forwards the native file attributes", () => {
    const html = renderToStaticMarkup(<FileInput accept=".csv,text/csv" capture="environment" disabled multiple />);
    expect(html).toContain('accept=".csv,text/csv"');
    expect(html).toContain('capture="environment"');
    expect(html).toContain('disabled=""');
    expect(html).toContain('multiple=""');
  });
});
