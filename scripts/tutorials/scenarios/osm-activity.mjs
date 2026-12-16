import services from "./osm-services.mjs";
import { navigation } from "./staff-round.mjs";

/** @returns {object} */
export function assignedActivity(activity, id, fixture) {
  const prerequisite = activity.prerequisite === navigation.prerequisite
    ? services.prerequisite
    : "ผู้ป่วยอยู่ในความรับผิดชอบของคุณ " + activity.prerequisite;
  return {
    ...activity, id, fixture, role: "OSM", prerequisite,
    initial: services.initial,
    steps: [services.steps[0], ...activity.steps.slice(1)],
  };
}
