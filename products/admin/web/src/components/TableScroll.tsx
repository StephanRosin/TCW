/** Scroll box for wide tables: focusable (WCAG 2.1.1), so keyboard users can scroll it sideways; the label names the region. */
import type { JSX, ReactNode } from "react";

export function TableScroll({ label, children }: Readonly<{ label: string; children: ReactNode }>): JSX.Element {
  return (
    <div className="table-scroll" role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}
