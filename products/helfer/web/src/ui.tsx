import { useEffect, useRef, useState, type JSX, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@tcw/tournament-ui";
import { ApiError, GENERIC_ERROR, type MemberShift } from "./api.js";
import { useServerText } from "./format.js";

/** Schilder-Reihe: one tag per place. Taken = filled (never a name), own = "Du", free below the minimum = dashed accent. */
export function TagRow({ shift, ownIds, label: spoken }: Readonly<{ shift: Pick<MemberShift, "taken" | "max" | "min" | "waitlist" | "mine">; ownIds: Set<number>; label?: string }>): JSX.Element {
  const { t, tp } = useI18n();
  const own = shift.mine.filter((m) => m.status === "registered" && ownIds.has(m.personId)).length;
  const others = Math.max(0, shift.taken - own);
  const tags: { kind: "own" | "taken" | "need" | "free" }[] = [
    ...Array.from({ length: own }, () => ({ kind: "own" as const })),
    ...Array.from({ length: others }, () => ({ kind: "taken" as const })),
  ];
  for (let i = shift.taken; i < shift.max; i++) tags.push({ kind: i < shift.min ? "need" : "free" });
  const free = Math.max(0, shift.max - shift.taken);
  const label = [t("tags.taken", { taken: shift.taken, max: shift.max }), free > 0 ? tp("tags.free", free) : t("tags.full")];
  if (shift.waitlist > 0) label.push(t("tags.onReserve", { n: shift.waitlist }));
  return (
    <div className="tags" role="img" aria-label={spoken ?? label.join(", ")}>
      {tags.map((tag, i) => <span key={i} className={`tag tag--${tag.kind}`}>{tag.kind === "own" ? t("tags.you") : ""}</span>)}
      {shift.waitlist > 0 && <span className="tags__reserve">{t("tags.reserve", { n: shift.waitlist })}</span>}
    </div>
  );
}

/** Focus the first field or action in a sheet step (not the × button), else its title. */
export function focusFirst(root: HTMLElement | null | undefined): void {
  root?.querySelector<HTMLElement>("input, textarea, button:not(.sheet__close):not(:disabled):not([tabindex=\"-1\"]), .done__title")?.focus();
}

/** Bottom sheet: the page behind is dimmed and inert (rule 5); closes with Escape or the backdrop; focus returns to the opener. */
export function Sheet({ title, onClose, children }: Readonly<{ title: string; onClose: () => void; children: ReactNode }>): JSX.Element {
  const { t } = useI18n();
  const [closing, setClosing] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = (): void => setClosing(true);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const layer = ref.current?.parentElement;
    // The whole page, bottom navigation included; the sheet lives in its own layer next to it.
    const behind = [...document.body.children].filter((el) => el !== layer);
    for (const el of behind) el.setAttribute("inert", "");
    focusFirst(ref.current);
    const onKey = (e: KeyboardEvent): void => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    return () => {
      for (const el of behind) el.removeAttribute("inert");
      document.removeEventListener("keydown", onKey);
      // After the re-render the closing caused: the opener may be gone (signed up: it became a badge).
      setTimeout(() => (opener?.isConnected ? opener : document.querySelector<HTMLElement>("h1"))?.focus());
    };
  }, []);
  // A portal next to the page, which is inert while the sheet is open.
  return createPortal(
    <div className={`sheet-layer${closing ? " is-closing" : ""}`} onAnimationEnd={(e) => { if (closing && e.target === ref.current) onClose(); }}>
      {/* Mouse convenience only: Escape and the × button close it for keyboards and screen readers. */}
      <button type="button" className="sheet-backdrop" tabIndex={-1} aria-hidden="true" onClick={close} />
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" ref={ref}>
        <div className="sheet__head">
          <h2 id="sheet-title">{title}</h2>
          <button type="button" className="sheet__close" onClick={close} aria-label={t("common.close")}>×</button>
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
export function Turnstile({ siteKey, onToken }: Readonly<{ siteKey: string | null; onToken: (token: string | undefined) => void }>): JSX.Element | null {
  const { language } = useI18n();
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
        id = window.turnstile.render(ref.current, { sitekey: siteKey, callback: onToken, "expired-callback": () => onToken(undefined), language });
      }
    });
    return () => { if (id) window.turnstile?.remove(id); };
  }, [siteKey, onToken, language]);
  return siteKey ? <div className="turnstile" ref={ref} /> : null;
}

export function Message({ kind, children }: Readonly<{ kind: "success" | "error" | "info"; children: ReactNode }>): JSX.Element {
  return <div className={`msg msg--${kind}${kind === "success" ? " reveal" : ""}`} role={kind === "error" ? "alert" : "status"}>{children}</div>;
}

/** A button that asks once more before it acts ("Wirklich austragen?"). */
export function ConfirmButton({ label, confirm, onConfirm, danger }: Readonly<{ label: string; confirm: string; onConfirm: () => Promise<void>; danger?: boolean }>): JSX.Element {
  const { t } = useI18n();
  const serverText = useServerText();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const back = (): void => { setAsking(false); setTimeout(() => trigger.current?.focus()); };
  const act = (): void => {
    setBusy(true);
    setFailed(null);
    void onConfirm().catch((e: unknown) => {
      setFailed(serverText(e instanceof ApiError ? e.message : GENERIC_ERROR));
      back();
    }).finally(() => setBusy(false));
  };
  if (!asking) {
    return (
      <span className="confirm">
        <button ref={trigger} type="button" className={`tcw-btn${danger ? " tcw-btn--danger" : ""}`} onClick={() => setAsking(true)}>{label}</button>
        {failed && <Message kind="error">{failed}</Message>}
      </span>
    );
  }
  return (
    <span className="confirm">
      <button type="button" className="tcw-btn tcw-btn--danger" disabled={busy} onClick={act}>{confirm}</button>
      <button type="button" className="tcw-btn" onClick={back}>{t("common.cancel")}</button>
    </span>
  );
}
