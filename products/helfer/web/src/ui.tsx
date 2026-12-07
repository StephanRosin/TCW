import { useEffect, useRef, useState, type JSX, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { MemberShift } from "./api.js";

/** Schilder-Reihe: one tag per place. Taken = filled (never a name), own = "Du", free below the minimum = dashed accent. */
export function TagRow({ shift, ownIds }: { shift: MemberShift; ownIds: Set<number> }): JSX.Element {
  const own = shift.mine.filter((m) => m.status === "registered" && ownIds.has(m.personId)).length;
  const others = Math.max(0, shift.taken - own);
  const tags: { kind: "own" | "taken" | "need" | "free" }[] = [
    ...Array.from({ length: own }, () => ({ kind: "own" as const })),
    ...Array.from({ length: others }, () => ({ kind: "taken" as const })),
  ];
  for (let i = shift.taken; i < shift.max; i++) tags.push({ kind: i < shift.min ? "need" : "free" });
  const free = Math.max(0, shift.max - shift.taken);
  return (
    <div className="tags" role="img" aria-label={`${shift.taken} von ${shift.max} Plätzen besetzt${free > 0 ? `, ${free} frei` : ", voll"}${shift.waitlist > 0 ? `, ${shift.waitlist} auf Reserve` : ""}`}>
      {tags.map((t, i) => <span key={i} className={`tag tag--${t.kind}`}>{t.kind === "own" ? "Du" : ""}</span>)}
      {shift.waitlist > 0 && <span className="tags__reserve">+{shift.waitlist} Reserve</span>}
    </div>
  );
}

/** Bottom sheet: the page behind is dimmed and inert (rule 5); closes with Escape or the backdrop. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }): JSX.Element {
  const [closing, setClosing] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = (): void => setClosing(true);
  useEffect(() => {
    const main = document.getElementById("main");
    main?.setAttribute("inert", "");
    ref.current?.querySelector<HTMLElement>("input, button:not(.sheet__close)")?.focus();
    const onKey = (e: KeyboardEvent): void => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    return () => { main?.removeAttribute("inert"); document.removeEventListener("keydown", onKey); };
  }, []);
  // Outside #main, which is inert while the sheet is open.
  return createPortal(
    <div className={`sheet-layer${closing ? " is-closing" : ""}`} onAnimationEnd={(e) => { if (closing && e.target === ref.current) onClose(); }}>
      <div className="sheet-backdrop" onClick={close} />
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" ref={ref}>
        <div className="sheet__head">
          <h2 id="sheet-title">{title}</h2>
          <button type="button" className="sheet__close" onClick={close} aria-label="Schliessen">×</button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

let turnstileScript: Promise<void> | null = null;
declare global {
  interface Window { turnstile?: { render(el: HTMLElement, o: { sitekey: string; callback(token: string): void; "expired-callback"(): void; language: string }): string; remove(id: string): void } }
}

/** Cloudflare Turnstile; renders nothing without a site key (development, or before the keys exist). */
export function Turnstile({ siteKey, onToken }: { siteKey: string | null; onToken: (token: string | undefined) => void }): JSX.Element | null {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!siteKey || !ref.current) return;
    let id: string | undefined;
    turnstileScript ??= new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("Turnstile"));
      document.head.append(s);
    });
    void turnstileScript.then(() => {
      if (ref.current && window.turnstile) {
        id = window.turnstile.render(ref.current, { sitekey: siteKey, callback: onToken, "expired-callback": () => onToken(undefined), language: "de" });
      }
    });
    return () => { if (id) window.turnstile?.remove(id); };
  }, [siteKey, onToken]);
  return siteKey ? <div className="turnstile" ref={ref} /> : null;
}

export function Message({ kind, children }: { kind: "success" | "error" | "info"; children: ReactNode }): JSX.Element {
  return <div className={`msg msg--${kind}${kind === "success" ? " reveal" : ""}`} role={kind === "error" ? "alert" : "status"}>{children}</div>;
}

/** A button that asks once more before it acts ("Wirklich austragen?"). */
export function ConfirmButton({ label, confirm, onConfirm, danger }: { label: string; confirm: string; onConfirm: () => Promise<void>; danger?: boolean }): JSX.Element {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!asking) return <button type="button" className={`tcw-btn${danger ? " tcw-btn--danger" : ""}`} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <span className="confirm">
      <button type="button" className="tcw-btn tcw-btn--danger" disabled={busy} onClick={() => { setBusy(true); void onConfirm().finally(() => setBusy(false)); }}>{confirm}</button>
      <button type="button" className="tcw-btn" onClick={() => setAsking(false)}>Abbrechen</button>
    </span>
  );
}
