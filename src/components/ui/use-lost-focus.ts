"use client";

import { useEffect, useRef, type RefObject } from "react";

/**
 * A form locks while it waits, so the field or button that had the focus loses it, and the keyboard starts again at the
 * top of the page. When `answer` changes, a lost focus moves to the returned element: give it to the region that holds
 * the answer, with `tabIndex={-1}`. A user who has moved on to another control keeps the focus there, and so does a
 * wrong field that `useFieldErrors` focused, when that hook is called first.
 */
export function useLostFocus(formRef: RefObject<HTMLFormElement | null>, answer: unknown): RefObject<HTMLDivElement | null> {
  const targetRef = useRef<HTMLDivElement>(null);
  const seenAnswer = useRef(answer);

  useEffect(() => {
    if (seenAnswer.current === answer) return;
    seenAnswer.current = answer;
    const focused = document.activeElement;
    // A press on a locked button focuses the page region around the form.
    if (!focused || focused.matches(":disabled") || (formRef.current && focused.contains(formRef.current))) targetRef.current?.focus();
  }, [answer, formRef]);

  return targetRef;
}
