"use client";

import { unstable_rethrow } from "next/navigation";
import { startTransition, useActionState, useRef, useState, type FormEvent } from "react";

/** For updates and terminal transitions whose current state is shown on the page after a reload. */
export const unknownOutcomeMessage =
  "ดูข้อมูลล่าสุดก่อนทำรายการใหม่";

export const connectionFailureMessage = "เชื่อมต่อระบบไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง";

/**
 * `useActionState` for mutations whose request may fail before a result is confirmed
 * (network loss, server crash). A thrown dispatch keeps the previous state and reports
 * an unknown outcome instead of unmounting the page into an error boundary. The flag
 * stays set until a later dispatch is confirmed or the page is reloaded.
 * Next.js navigation signals (redirect, notFound) are rethrown unchanged.
 *
 * `resendUnconfirmed` dispatches the exact payload of the unconfirmed request again, so its
 * submission identity (nonce, expected version, natural key) is unchanged. It is only offered
 * where the server deduplicates that identity; it never runs on its own.
 *
 * `provesNothing` names the answers the server gives before it looks for the saved result, such as an ended session.
 * After a resend they say nothing about the first request, so the state is shown and the outcome stays unknown.
 */
export function useMutationActionState<State, Payload>(
  action: (state: Awaited<State>, payload: Payload) => State | Promise<State>,
  initialState: Awaited<State>,
  options: { provesNothing?: (state: Awaited<State>) => boolean } = {},
): [
  state: Awaited<State>,
  dispatch: (payload: Payload) => void,
  pending: boolean,
  unknownOutcome: boolean,
  resendUnconfirmed: () => void,
] {
  const [unknownOutcome, setUnknownOutcome] = useState(false);
  const unconfirmedPayload = useRef<{ payload: Payload } | null>(null);
  const [state, dispatch, pending] = useActionState<State, Payload>(async (previous, payload): Promise<Awaited<State>> => {
    try {
      const next = await action(previous, payload);
      if (unconfirmedPayload.current?.payload === payload && options.provesNothing?.(next)) return next;
      unconfirmedPayload.current = null;
      setUnknownOutcome(false);
      return next;
    } catch (error) {
      unstable_rethrow(error);
      unconfirmedPayload.current = { payload };
      setUnknownOutcome(true);
      return previous;
    }
  }, initialState);

  function resendUnconfirmed(): void {
    const unconfirmed = unconfirmedPayload.current;
    if (!unconfirmed || pending) {
      return;
    }
    startTransition(() => dispatch(unconfirmed.payload));
  }

  return [state, dispatch, pending, unknownOutcome, resendUnconfirmed];
}

class UnconfirmedOutcomeError extends Error {}

/**
 * For mutations whose server action answers `UNAVAILABLE` for any unexpected failure: the write may have committed, so
 * `useMutationActionState` must report an unknown outcome, not a failure.
 */
export function withUnavailableAsUnknown<State extends { status: string; code?: string }, Payload>(
  action: (state: State, payload: Payload) => Promise<State>,
): (state: State, payload: Payload) => Promise<State> {
  return async (previous, payload): Promise<State> => {
    const result = await action(previous, payload);
    if (result.status === "ERROR" && result.code === "UNAVAILABLE") throw new UnconfirmedOutcomeError();
    return result;
  };
}

/**
 * For actions that are safe to repeat (sign-in, lookups): a request that fails before the
 * server answers becomes an ordinary retryable failure state.
 */
export function withConnectionFailure<State, Payload>(
  action: (state: Awaited<State>, payload: Payload) => State | Promise<State>,
  toFailureState: (previous: Awaited<State>) => Awaited<State>,
): (state: Awaited<State>, payload: Payload) => Promise<Awaited<State>> {
  return async (previous, payload): Promise<Awaited<State>> => {
    try {
      return await action(previous, payload);
    } catch (error) {
      unstable_rethrow(error);
      return toFailureState(previous);
    }
  };
}

/**
 * React resets uncontrolled fields after every `<form action>` call, including calls that
 * return validation errors. Dispatching from `onSubmit` keeps what the user typed; the
 * `action` prop stays on the form so submissions made before hydration still work.
 */
export function submitPreservingInput(dispatch: (formData: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>): void => {
    dispatchFormDataPreservingInput(event, dispatch);
  };
}

export type DispatchFormDataOptions = {
  /**
   * Names of UI-only controls (for example native radio groups that mirror a hidden contract field)
   * that must not be posted to the action.
   */
  readonly omitFields?: readonly string[];
};

/** Dispatches a native form submission without resetting its uncontrolled fields. */
export function dispatchFormDataPreservingInput(
  event: FormEvent<HTMLFormElement>,
  dispatch: (formData: FormData) => void,
  options: DispatchFormDataOptions = {},
): void {
  event.preventDefault();
  const submitter = (event.nativeEvent as SubmitEvent).submitter;
  const formData = new FormData(
    event.currentTarget,
    (submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement) &&
      submitter.form === event.currentTarget
      ? submitter
      : undefined,
  );
  for (const field of options.omitFields ?? []) {
    formData.delete(field);
  }
  startTransition(() => dispatch(formData));
}
