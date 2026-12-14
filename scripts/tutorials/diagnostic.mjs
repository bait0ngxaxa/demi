const stages = {
  arguments: ["SCENARIO_INVALID", "Use --list, --validate or --scenario <id> with --manual or --device desktop|mobile|all"],
  environment: ["ENVIRONMENT_INVALID", "Disposable environment required"],
  media: ["DEPENDENCY_UNAVAILABLE", "Check FFmpeg, FFprobe and libx264"],
  chromium: ["DEPENDENCY_UNAVAILABLE", "Check Playwright, Chromium and video support"],
  lock: ["DATABASE_BUSY", "Disposable database lock unavailable"],
  database: ["DATABASE_IDENTITY_INVALID", "Check disposable database and marker"],
  persistence: ["BUSINESS_VERIFICATION_FAILED", "Saved record or audit does not match the demonstrated operation"],
  fixture: ["FIXTURE_FAILED", "Fixture reset or provisioning failed"],
  server: ["STARTUP_FAILED", "Temporary server or browser failed"],
  authentication: ["AUTHENTICATION_FAILED", "Synthetic sign-in failed"],
  context: ["RECORDING_FAILED", "Browser context setup failed"],
  navigation: ["STATE_ASSERTION_FAILED", "Initial navigation failed"],
  target: ["TARGET_NOT_FOUND", "Expected UI target unavailable"],
  actionability: ["TARGET_NOT_ACTIONABLE", "Target not ready or unstable"],
  presentation: ["OVERLAY_INTERRUPTED", "Required instruction interrupted"],
  interaction: ["INTERACTION_FAILED", "Browser interaction or pointer confirmation failed"],
  state: ["STATE_ASSERTION_FAILED", "Expected route or application state unavailable"],
  finalization: ["RECORDING_FAILED", "Video finalization failed"],
  encoding: ["ENCODING_FAILED", "H.264 encoding failed"],
  verification: ["VIDEO_VERIFICATION_FAILED", "Media probe or decoding failed"],
  publication: ["ARTIFACT_PUBLICATION_FAILED", "Artifact preparation or publication failed"],
  cleanup: ["CLEANUP_FAILED", "Resource cleanup failed"],
};
const issues = {
  disconnected: "Instruction target disconnected or replaced",
  hidden: "Target no longer visible",
  removed: "Instruction overlay removed",
  placement: "No valid placement for instruction",
};

/** Only internal stage keys and validated scenario fields enter diagnostics. @returns {object} */
export function diagnostic({ scenario, device, stage, step, action, issue, cleanup }) {
  const [category, reason] = stages[stage];
  return {
    scenario,
    device,
    stage,
    step,
    action,
    category,
    reason: Object.hasOwn(issues, issue) ? issues[issue] : reason,
    cleanup: cleanup ? "CLEANUP_FAILED" : undefined,
  };
}
