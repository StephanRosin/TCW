import { useLayoutEffect, useRef } from "react";

/**
 * Scrolls a horizontally scrolling tab strip so its current tab (aria-current="page") is visible
 * (phones show only the first few tabs). Moves the strip itself, never the page under the sticky bar. The key
 * includes the tab count (hidden tabs appear once the settings load) and the language (labels change width).
 */
export function useSelectedInView<T extends HTMLElement>(selectedKey: string) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const strip = ref.current;
    const tab = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!strip || !tab || strip.scrollWidth <= strip.clientWidth) return;
    const offset = tab.getBoundingClientRect().left - strip.getBoundingClientRect().left + strip.scrollLeft;
    strip.scrollLeft = offset - (strip.clientWidth - tab.offsetWidth) / 2;
  }, [selectedKey]);
  return ref;
}
