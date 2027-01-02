// Warns before leaving a page with unsaved changes, for every way of leaving:
//  - refresh / closing the tab: the browser's own "Leave site?" box (beforeunload);
//  - links inside the app: asked here before Next's <Link> handler runs (capture phase on the document);
//  - the Back button: a guard entry is added to history while there are unsaved changes; Back pops it and we ask.
// Used by components/AssessmentEditor.tsx. Kept free of React so it can be tested with a fake window.

export const LEAVE_MESSAGE = 'You have unsaved changes to this assessment. Leave without saving them?';

type Anchor = { href: string; target: string; hasAttribute(name: string): boolean };
type Clickish = Event & { button?: number; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean };
type GuardWindow = Pick<EventTarget, 'addEventListener' | 'removeEventListener'> & {
  document: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  location: { href: string };
  history: { state: unknown; pushState(state: unknown, unused: string, url?: string): void; back(): void };
};

/** True for a plain click on a link that would navigate this tab to another page of the same site. */
export function isLeavingLinkClick(e: Clickish, a: Anchor, here: string): boolean {
  if (e.defaultPrevented || (e.button ?? 0) !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
  if ((a.target && a.target !== '_self') || a.hasAttribute('download')) return false;
  const to = new URL(a.href, here);
  const from = new URL(here);
  if (to.origin !== from.origin) return false; // leaving the site: beforeunload covers it
  return !(to.pathname === from.pathname && to.search === from.search); // same page (#anchor) is not leaving
}

export function installLeaveGuard(win: GuardWindow, opts: { isDirty: () => boolean; ask: (message: string) => boolean }) {
  let armed = false; // a guard entry is on top of history

  const onBeforeUnload = (e: Event) => {
    if (!opts.isDirty()) return;
    e.preventDefault();
    (e as BeforeUnloadEvent).returnValue = ''; // older browsers need this to show the box
  };

  const onClick = (e: Event) => {
    if (!opts.isDirty()) return;
    const anchor = (e.target as { closest?: (s: string) => Anchor | null } | null)?.closest?.('a[href]');
    if (!anchor || !isLeavingLinkClick(e as Clickish, anchor, win.location.href)) return;
    if (opts.ask(LEAVE_MESSAGE)) return;
    e.preventDefault();
    e.stopPropagation(); // keeps Next's <Link> from navigating
  };

  const onPopState = () => {
    if (!armed) return;
    armed = false; // Back popped our guard entry; we're still on the editor
    if (opts.isDirty() && !opts.ask(LEAVE_MESSAGE)) {
      push(); // stay: put the guard back for the next Back
      return;
    }
    win.history.back(); // leave (or nothing to lose): carry on to the page before the editor
  };

  function push() {
    const state = win.history.state && typeof win.history.state === 'object' ? win.history.state : {};
    win.history.pushState({ ...state, proofhireLeaveGuard: true }, '', win.location.href);
    armed = true;
  }

  win.addEventListener('beforeunload', onBeforeUnload);
  win.document.addEventListener('click', onClick, { capture: true });
  win.addEventListener('popstate', onPopState);

  return {
    /** Call after every change to the dirty state. Adds the Back guard the first time there are unsaved changes. */
    update() {
      if (opts.isDirty() && !armed) push();
    },
    dispose() {
      win.removeEventListener('beforeunload', onBeforeUnload);
      win.document.removeEventListener('click', onClick, { capture: true });
      win.removeEventListener('popstate', onPopState);
    },
  };
}
