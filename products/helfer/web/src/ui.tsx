import { useEffect, useRef, useState, type JSX, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@tcw/tournament-ui";
import { ApiError, GENERIC_ERROR, type MemberShift } from "./api.js";
import { useServerText } from "./format.js";

/** Schilder-Reihe: one tag per place. Taken = filled (never a name), own = "Du", free below the minimum = dashed accent. */
export function TagRow({ shift, ownIds, label: spoken, count = true, explainMin = false }: Readonly<{
  shift: Pick<MemberShift, "taken" | "max" | "min" | "waitlist" | "mine">; ownIds: Set<number>; label?: string; count?: boolean; explainMin?: boolean;
}>): JSX.Element {
  const { t, tp } = useI18n();
  const own = shift.mine.filter((m) => m.status === "registered" && ownIds.has(m.personId)).length;
  const others = Math.max(0, shift.taken - own);
  const tags: { kind: "own" | "taken" | "need" | "free" }[] = [
    ...Array.from({ length: own }, () => ({ kind: "own" as const })),
    ...Array.from({ length: others }, () => ({ kind: "taken" as const })),
  ];
  for (let i = shift.taken; i < shift.max; i++) tags.push({ kind: i < shift.min ? "need" : "free" });
  const free = Math.max(0, shift.max - shift.taken);
  const label = [tp("tags.taken", shift.taken, { max: shift.max }), free > 0 ? tp("tags.free", free) : t("tags.full")];
  if (shift.waitlist > 0) label.push(t("tags.onReserve", { n: shift.waitlist }));
  const showMinHint = explainMin && shift.min > 0 && shift.min < shift.max;
  return (
    <div className="tags-wrap">
      <div className="tags" role="img" aria-label={spoken ?? label.join(", ")}>
        {tags.map((tag, i) => <span key={i} className={`tag tag--${tag.kind}`}>{tag.kind === "own" ? t("tags.you") : ""}</span>)}
        {count && <span className="tags__count num">{t("tags.count", { n: shift.taken, max: shift.max })}</span>}
        {shift.waitlist > 0 && <span className="tags__reserve">{t("tags.reserve", { n: shift.waitlist })}</span>}
      </div>
      {showMinHint && <p className="tags__hint">{t("tags.minMax", { min: shift.min, max: shift.max })}</p>}
    </div>
  );
}

/** Focus the first field or action in a sheet step (not the × button), else its title. */
export function focusFirst(root: HTMLElement | null | undefined): void {
  root?.querySelector<HTMLElement>("input, textarea, button:not(.sheet__close):not(:disabled):not([tabindex=\"-1\"]), .done__title")?.focus();
}

/** Longer than --dur-exit (160 ms): closes the sheet even when no animationend comes (animation: none, hidden tab). */
const CLOSE_FALLBACK_MS = 400;

/** Bottom sheet: the page behind is dimmed and inert (rule 5); closes with Escape or the backdrop; focus returns to the opener.
 *  Once something was typed or ticked, a stray tap on the backdrop no longer closes it; Escape and × still do. */
export function Sheet({ title, onClose, children }: Readonly<{ title: string; onClose: () => void; children: ReactNode }>): JSX.Element {
  const { t } = useI18n();
  const [closing, setClosing] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const closed = useRef(false);
  const dirty = useRef(false);
  const fallback = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const finish = (): void => {
    if (closed.current) return;
    closed.current = true;
    onClose();
  };
  const close = (): void => {
    setClosing(true);
    clearTimeout(fallback.current);
    fallback.current = setTimeout(finish, CLOSE_FALLBACK_MS);
  };
  // Escape calls the latest close (and so the latest onClose), while the effect below runs once per opening.
  const latestClose = useRef(close);
  useEffect(() => {
    latestClose.current = close;
  });
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const layer = ref.current?.parentElement;
    // The whole page, bottom navigation included; the sheet lives in its own layer next to it.
    const behind = [...document.body.children].filter((el) => el !== layer);
    for (const el of behind) el.setAttribute("inert", "");
    focusFirst(ref.current);
    const onKey = (e: KeyboardEvent): void => { if (e.key === "Escape") latestClose.current(); };
    document.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(fallback.current);
      for (const el of behind) el.removeAttribute("inert");
      document.removeEventListener("keydown", onKey);
      // After the re-render the closing caused: the opener may be gone (signed up: it became a badge).
      setTimeout(() => (opener?.isConnected ? opener : document.querySelector<HTMLElement>("h1"))?.focus());
    };
  }, []);
  // A portal next to the page, which is inert while the sheet is open.
  return createPortal(
    <div className={`sheet-layer${closing ? " is-closing" : ""}`} onAnimationEnd={(e) => { if (closing && e.target === ref.current) finish(); }}>
      {/* Mouse convenience only: Escape and the × button close it for keyboards and screen readers. */}
      <button type="button" className="sheet-backdrop" tabIndex={-1} aria-hidden="true" onClick={() => { if (!dirty.current) close(); }} />
      <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" ref={ref} onInput={() => { dirty.current = true; }}>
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
  interface Window { turnstile?: { render(el: HTMLElement, o: { sitekey: string; callback(token: string): void; "expired-callback"(): void; "error-callback"(): void; language: string }): string; remove(id: string): void } }
}

/** Loads the script once; a failed load forgets the promise, so the next widget tries again. */
function loadTurnstile(): Promise<void> {
  turnstileScript ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = () => (window.turnstile ? resolve() : reject(new Error("Turnstile: script loaded without window.turnstile")));
    s.onerror = () => { s.remove(); reject(new Error("Turnstile: script failed to load")); };
    document.head.append(s);
  }).catch((e: unknown) => {
    turnstileScript = null;
    throw e;
  });
  return turnstileScript;
}

/** Cloudflare Turnstile; renders nothing without a site key (development, or before the keys exist). onError: script or challenge failed. */
export function Turnstile({ siteKey, onToken, onError }: Readonly<{ siteKey: string | null; onToken: (token: string | undefined) => void; onError: () => void }>): JSX.Element | null {
  const { language } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!siteKey || !ref.current) return;
    // A language switch or StrictMode runs the cleanup before the script is there: no widget for a dead effect.
    let active = true;
    let id: string | undefined;
    loadTurnstile().then(() => {
      if (active && ref.current && window.turnstile) {
        id = window.turnstile.render(ref.current, {
          sitekey: siteKey, callback: onToken, language,
          "expired-callback": () => onToken(undefined),
          "error-callback": () => { onToken(undefined); onError(); },
        });
      }
    }, (e: unknown) => {
      console.error(e);
      if (active) onError();
    });
    return () => {
      active = false;
      if (id) window.turnstile?.remove(id);
    };
  }, [siteKey, onToken, onError, language]);
  return siteKey ? <div className="turnstile" ref={ref} /> : null;
}

export function Message({ kind, children }: Readonly<{ kind: "success" | "error" | "info"; children: ReactNode }>): JSX.Element {
  return <div className={`msg msg--${kind}${kind === "success" ? " reveal" : ""}`} role={kind === "error" ? "alert" : "status"}>{children}</div>;
}

/** A button that asks once more before it acts ("Wirklich austragen?"). Cancel sits in the initial tap area so a double-tap never confirms by accident. */
export function ConfirmButton({ label, confirm, context, onConfirm, danger }: Readonly<{
  label: string; confirm: string; context?: string; onConfirm: () => Promise<void>; danger?: boolean;
}>): JSX.Element {
  const { t } = useI18n();
  const serverText = useServerText();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  // The server's German text, translated at render so a language switch reaches it.
  const [failed, setFailed] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const back = (): void => { setAsking(false); setTimeout(() => trigger.current?.focus()); };
  const act = (): void => {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    void onConfirm().catch((e: unknown) => {
      setFailed(e instanceof ApiError ? e.message : GENERIC_ERROR);
      back();
    }).finally(() => setBusy(false));
  };
  if (!asking) {
    return (
      <span className="confirm">
        <button ref={trigger} type="button" className={`tcw-btn${danger ? " tcw-btn--danger" : ""}`} onClick={() => setAsking(true)}>{label}</button>
        {failed && <Message kind="error">{serverText(failed)}</Message>}
      </span>
    );
  }
  return (
    <div className="confirm-box" role="group" aria-label={label}>
      {context && <p className="confirm-box__context">{context}</p>}
      <div className="confirm-box__actions">
        <button type="button" className="tcw-btn" disabled={busy} onClick={back}>{t("common.cancel")}</button>
        <button type="button" className="tcw-btn tcw-btn--danger" disabled={busy} onClick={act}>{confirm}</button>
      </div>
    </div>
  );
}
