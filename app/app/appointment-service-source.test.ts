import { describe, expect, it } from "vitest";

import { appointmentServiceText } from "./appointment-service-source";

describe("appointmentServiceText", () => {
  it("shows one label when the type and the requested service read the same", () => {
    expect(appointmentServiceText("FOLLOW_UP", "FOLLOW_UP")).toBe("ติดตาม");
  });

  it("shows the type, then the service, when the labels differ", () => {
    expect(appointmentServiceText("FOLLOW_UP", "SCREENING")).toBe("ติดตาม · คัดกรอง");
    expect(appointmentServiceText("ASSESSMENT", "FOLLOW_UP")).toBe("ประเมิน · ติดตาม");
  });

  it("shows only the type when no service was requested", () => {
    expect(appointmentServiceText("FOLLOW_UP", null)).toBe("ติดตาม");
  });
});
