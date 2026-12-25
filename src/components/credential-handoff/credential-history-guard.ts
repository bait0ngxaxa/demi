/*
 * Back cannot be cancelled in every browser, so while a one-time link is live the document holds one extra history
 * entry with the same URL: Back uses that entry up and the page stays. Browser history belongs to the document, so
 * this state does too, and at most one entry exists. Next drops custom `history.state` when it writes an entry again
 * (for example after router.refresh()), so the entry is recognised by this memory and the URL, never by a marker.
 */

/** A `back()` that reports nothing must not keep the dialog locked. */
const REMOVAL_TIMEOUT_MS = 1_000;

/** URL of the page while the extra entry is on top of it; null when there is none. */
let armedUrl: string | null = null;
let entryUsedUp: () => void = () => {};
/** Ends the wait for our own `history.back()`; null when none is on its way. */
let finishRemoval: (() => void) | null = null;
/** What a dialog asked for while the entry of an earlier one was still being removed. */
let afterRemoval: (() => void) | null = null;
let abandonTimer: number | null = null;

function cancelAbandon(): void {
  if (abandonTimer !== null) window.clearTimeout(abandonTimer);
  abandonTimer = null;
}

function disarm(): void {
  armedUrl = null;
  window.removeEventListener("popstate", handlePopState, true);
}

function handlePopState(event: PopStateEvent): void {
  const ours = window.location.href === armedUrl;
  // The page did not change: the router, Up navigation and the search drafts must not react to our entry.
  if (ours) event.stopImmediatePropagation();
  disarm();
  if (finishRemoval) finishRemoval();
  else if (ours) entryUsedUp();
}

function removeEntry(onRemoved: () => void): void {
  const timeout = window.setTimeout(finish, REMOVAL_TIMEOUT_MS);
  function finish(): void {
    window.clearTimeout(timeout);
    finishRemoval = null;
    disarm();
    onRemoved();
    const next = afterRemoval;
    afterRemoval = null;
    next?.();
  }
  finishRemoval = finish;
  window.history.back();
}

/**
 * Adds the entry, or takes over the one that is already there. `onUsedUp` runs when Back removes it. Browsers ignore
 * entries added without the user, so never call this in response to that Back: wait for the user's next choice.
 */
export function armHistoryEntry(onUsedUp: () => void): void {
  cancelAbandon();
  if (finishRemoval) {
    afterRemoval = () => armHistoryEntry(onUsedUp);
    return;
  }
  entryUsedUp = onUsedUp;
  if (armedUrl === window.location.href) return;
  disarm();
  // Next passes a state that carries its own `__NA` through without a render, so this only duplicates the entry.
  window.history.pushState(window.history.state, "");
  armedUrl = window.location.href;
  window.addEventListener("popstate", handlePopState, true);
}

/**
 * Removes the entry, then runs `onReleased`: a navigation started before the late `back()` lands could end on the
 * wrong entry. Returns false when nothing was armed and `onReleased` has already run.
 */
export function releaseHistoryEntry(onReleased: () => void): boolean {
  cancelAbandon();
  if (finishRemoval) {
    afterRemoval = onReleased;
    return true;
  }
  if (armedUrl !== window.location.href) {
    // Not armed, or the application moved on: going back would leave a page that is not ours.
    disarm();
    onReleased();
    return false;
  }
  removeEntry(onReleased);
  return true;
}

/**
 * For an unmount without a choice. Decides in a later task, because React Strict Mode unmounts and mounts again: the
 * entry stays when something armed again, or when the page changed and the entry is no longer on top.
 */
export function abandonHistoryEntry(): void {
  afterRemoval = null;
  if (armedUrl === null || finishRemoval) return;
  cancelAbandon();
  abandonTimer = window.setTimeout(() => {
    abandonTimer = null;
    if (armedUrl === null) return;
    if (armedUrl === window.location.href) removeEntry(() => {});
    else disarm();
  }, 0);
}

/** For leaving the document on purpose: true when the destination should replace the entry instead of following it. */
export function surrenderHistoryEntry(): boolean {
  const armed = armedUrl !== null;
  cancelAbandon();
  disarm();
  return armed;
}
