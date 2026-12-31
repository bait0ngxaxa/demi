/** For any action refused because the session ended. It is not a missing permission. */
export const SESSION_EXPIRED_MESSAGE = "หมดเวลาเข้าสู่ระบบ กรุณาเข้าสู่ระบบอีกครั้ง แล้วทำรายการใหม่";

/**
 * Actions keep the code `FORBIDDEN` for an expired session, because clients branch on it. A client with its own fixed
 * "no permission" copy checks this first and leaves the explanation to the inline message.
 */
export function isSessionExpired(result: { message?: string | null }): boolean {
  return result.message === SESSION_EXPIRED_MESSAGE;
}
