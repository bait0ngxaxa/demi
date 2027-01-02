import { z } from "zod";

export const selfRegistrationListFilterSchema = z.enum(["ALL", "SELF_REGISTERED"]);
