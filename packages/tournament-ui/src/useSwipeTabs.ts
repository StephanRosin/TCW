import { useEffect, useLayoutEffect, useRef } from "react";

/** Phones and tablets up to the two-row header (74rem); wider screens show every tab in the header. */
const SWIPE_MEDIA = "(max-width: 74rem)";
const MIN_DISTANCE = 70;
const MAX_DURATION_MS = 700;
const MIN_FLICK_PX = 44;
const FLICK_FRACTION = 0.14;
const DRAG_FRACTION = 0.32;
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
  viewport?: number,
): View | null {
  // Bei einer sichtbaren Ziehbewegung zählt auch ein langsames, bewusstes Weiterziehen.
  const threshold = viewport ? Math.min(MIN_DISTANCE, Math.max(MIN_FLICK_PX, viewport * FLICK_FRACTION)) : MIN_DISTANCE;
  const deliberate = viewport && Math.abs(dx) >= viewport * DRAG_FRACTION;
  if ((!deliberate && ms > MAX_DURATION_MS) || Math.abs(dx) < threshold || Math.abs(dx) < 2 * Math.abs(dy)) return null;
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

const MOVE_THRESHOLD = 10;
const SWIPE_DURATION = 210;
const RETURN_DURATION = 150;

interface Gesture {
  x: number;
  y: number;
  t: number;
  scrollers: ReturnType<typeof scrollersAt>;
  drag: number;
  page: HTMLElement | null;
}

function canScroll({ el, left }: Gesture["scrollers"][number], dx: number): boolean {
  return dx > 0 ? left > 1 : left + el.clientWidth < el.scrollWidth - 1;
}

function settle(page: HTMLElement, distance: number, duration: number): void {
  page.style.removeProperty("translate");
  page.animate([{ translate: `${distance}px` }, { translate: "0px" }], {
    duration, easing: "cubic-bezier(.2,.75,.25,1)",
  });
}

/** Keep vertical scrolling and the system's edge gestures native. A wide table scrolls first. */
export function useSwipeTabs<View extends string>(
  views: ReadonlyArray<View>, active: View, onSelect: (view: View) => void, animate = false,
): void {
  const state = useRef({ views, active, onSelect });
  const entrance = useRef(0);
  useLayoutEffect(() => {
    state.current = { views, active, onSelect };
    if (!entrance.current) return;
    const page = document.getElementById("main");
    if (page) settle(page, entrance.current, SWIPE_DURATION);
    entrance.current = 0;
  }, [views, active, onSelect]);

  useEffect(() => {
    const media = window.matchMedia(SWIPE_MEDIA);
    const motion = window.matchMedia("(prefers-reduced-motion: no-preference)");
    let start: Gesture | null = null;
    const cancel = (): void => {
      if (start?.page && start.drag) settle(start.page, start.drag, RETURN_DURATION);
      start = null;
    };
    const onStart = (event: TouchEvent): void => {
      cancel();
      const touch = event.touches[0];
      if (!media.matches || event.touches.length !== 1 || !touch) return;
      const target = event.target;
      if (!(target instanceof Element) || target.closest(OWN_GESTURE) || document.querySelector("dialog[open]")) return;
      if (touch.clientX < EDGE || touch.clientX > window.innerWidth - EDGE) return;
      start = {
        x: touch.clientX, y: touch.clientY, t: event.timeStamp, scrollers: scrollersAt(target), drag: 0,
        page: animate && motion.matches ? document.getElementById("main") : null,
      };
    };
    const onMove = (event: TouchEvent): void => {
      const touch = event.touches[0];
      if (!start || !touch) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < MOVE_THRESHOLD) return;
      if (Math.abs(dx) < 1.5 * Math.abs(dy) || start.scrollers.some((s) => canScroll(s, dx))) {
        cancel();
        return;
      }
      if (!event.cancelable || window.getSelection()?.toString()) return;
      event.preventDefault();
      if (!start.page) return;
      const { views: list, active: current } = state.current;
      const neighbour = list[list.indexOf(current) + (dx < 0 ? 1 : -1)];
      // Leichter Widerstand am Anfang und Ende der Navigation.
      start.drag = dx * (neighbour ? 0.65 : 0.14);
      start.page.style.translate = `${start.drag}px`;
    };
    const onEnd = (event: TouchEvent): void => {
      const touch = event.changedTouches[0];
      if (!start || !touch) return;
      const scrolled = start.scrollers.some(({ el, left }) => Math.abs(el.scrollLeft - left) > 2);
      const { views: list, active: current, onSelect: select } = state.current;
      const dx = touch.clientX - start.x;
      const next = swipeTarget(list, current, dx, touch.clientY - start.y, event.timeStamp - start.t, animate ? window.innerWidth : undefined);
      if (!next || scrolled || window.getSelection()?.toString()) {
        cancel();
        return;
      }
      if (start.page) {
        start.page.style.removeProperty("translate");
        entrance.current = -Math.sign(dx) * Math.min(window.innerWidth * 0.42, 220);
      }
      start = null;
      select(next);
    };

    document.addEventListener("touchstart", onStart, { passive: true });
    if (animate) document.addEventListener("touchmove", onMove, { passive: false });
    document.addEventListener("touchend", onEnd, { passive: true });
    document.addEventListener("touchcancel", cancel, { passive: true });
    return () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", cancel);
      start?.page?.style.removeProperty("translate");
    };
  }, [animate]);
}
