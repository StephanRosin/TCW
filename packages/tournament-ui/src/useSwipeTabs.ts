import { useEffect, useRef } from "react";

/** Phones and tablets up to the two-row header (68rem); wider screens show every tab in the header. */
const SWIPE_MEDIA = "(max-width: 68rem)";
const MIN_DISTANCE = 70;
const MAX_DURATION_MS = 700;
/** iOS and Android use the screen edges for back/forward; a swipe starting there belongs to the system. */
const EDGE = 24;
/** Places with their own horizontal gesture: fields, maps, the 3D tour, open dialogs and menus.
 * Sideways scrolling boxes are handled in the hook: they scroll first, at their edge the tab changes. */
const OWN_GESTURE = "input, textarea, select, canvas, iframe, dialog[open], [data-no-swipe], .compact-menu__panel";

/** The view a horizontal swipe leads to, or null when it is no clear tab swipe. Left = next, right = previous. */
export function swipeTarget<View extends string>(
  views: ReadonlyArray<View>,
  active: View,
  dx: number,
  dy: number,
  ms: number,
): View | null {
  if (ms > MAX_DURATION_MS || Math.abs(dx) < MIN_DISTANCE || Math.abs(dx) < 2 * Math.abs(dy)) return null;
  const index = views.indexOf(active);
  if (index < 0) return null;
  return views[index + (dx < 0 ? 1 : -1)] ?? null;
}

/** Sideways scrolling boxes (tables, tab strips) under the touch, with their position at the start. */
function scrollersAt(target: Element): Array<{ el: Element; left: number }> {
  const found: Array<{ el: Element; left: number }> = [];
  for (let el: Element | null = target; el && el !== document.body; el = el.parentElement) {
    const overflow = getComputedStyle(el).overflowX;
    if ((overflow === "auto" || overflow === "scroll") && el.scrollWidth > el.clientWidth) found.push({ el, left: el.scrollLeft });
  }
  return found;
}

/** Sideways swipe anywhere on the page switches to the neighbouring tab (phones and tablets only). */
export function useSwipeTabs<View extends string>(views: ReadonlyArray<View>, active: View, onSelect: (view: View) => void): void {
  const state = useRef({ views, active, onSelect });
  useEffect(() => {
    state.current = { views, active, onSelect };
  });
  useEffect(() => {
    const media = window.matchMedia(SWIPE_MEDIA);
    let start: { x: number; y: number; t: number; scrollers: Array<{ el: Element; left: number }> } | null = null;
    const onStart = (event: TouchEvent): void => {
      const touch = event.touches[0];
      start = null;
      if (!media.matches || event.touches.length !== 1 || !touch) return;
      const target = event.target;
      if (!(target instanceof Element) || target.closest(OWN_GESTURE)) return;
      if (touch.clientX < EDGE || touch.clientX > window.innerWidth - EDGE) return;
      start = { x: touch.clientX, y: touch.clientY, t: event.timeStamp, scrollers: scrollersAt(target) };
    };
    const onEnd = (event: TouchEvent): void => {
      const touch = event.changedTouches[0];
      if (!start || !touch) return;
      // A wide table scrolls first; only once it stood still at its edge does the swipe change the tab.
      const scrolled = start.scrollers.some(({ el, left }) => Math.abs(el.scrollLeft - left) > 2);
      const { views: list, active: current, onSelect: select } = state.current;
      const next = swipeTarget(list, current, touch.clientX - start.x, touch.clientY - start.y, event.timeStamp - start.t);
      start = null;
      if (next && !scrolled && !window.getSelection()?.toString()) select(next);
    };
    const onCancel = (): void => {
      start = null;
    };
    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchend", onEnd, { passive: true });
    document.addEventListener("touchcancel", onCancel, { passive: true });
    return () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onCancel);
    };
  }, []);
}
