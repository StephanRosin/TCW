import { useCallback, useEffect, useRef, useState, type FormEvent, type JSX, type ReactNode } from "react";
import { api, ApiError, type PersonChoice } from "./api.js";
import { useI18n } from "@tcw/tournament-ui";
import { useServerText } from "./format.js";
import { focusFirst, Message, Turnstile } from "./ui.js";

type Step =
  | { kind: "who" }
  | { kind: "email"; email?: string }
  | { kind: "pick"; email: string; persons: PersonChoice[] }
  | { kind: "guest"; email: string }
  | { kind: "match"; handle: string; choices: string[] }
  | { kind: "mailbox"; handle: string | null; recovery: boolean }
  | { kind: "done"; done: Done };

/** What the sign-up says afterwards. title: a language key, plural when count is set; failed: nothing was registered (no mail follows). */
export interface Done { title: string; count?: number; lines: string[]; verifyMail: boolean; failed?: boolean }
export interface MemberBody { personId: number; email?: string; note?: string; remember?: boolean; turnstile?: string }
export interface GuestBody { firstName: string; lastName: string; email: string; note?: string; turnstile?: string }

interface Props {
  summary: ReactNode;
  /** Shown before the steps, e.g. "voll, du kommst auf die Reserve". */
  notice?: string;
  /** Shown above the guest form (collect mode: only the first day). */
  guestNotice?: string;
  devicePersons: PersonChoice[];
  siteKey: string | null;
  submitMember: (body: MemberBody) => Promise<Done>;
  submitGuest: (body: GuestBody) => Promise<{ handle: string; choices: string[] }>;
  /** ok: at least one registration went through. */
  onDone: (ok: boolean) => void;
  /** Back from the first step, e.g. to the day choice in collect mode. */
  onBack?: () => void;
}

/** Sign-up in the sheet: a known device picks a person; otherwise address → person, or the guest form. */
export function SignUp({ summary, notice, guestNotice, devicePersons, siteKey, submitMember, submitGuest, onDone, onBack }: Readonly<Props>): JSX.Element {
  const { t, tp } = useI18n();
  const serverText = useServerText();
  const [step, setStep] = useState<Step>(devicePersons.length > 0 ? { kind: "who" } : { kind: "email" });
  // Translated at render: a server text (German) or a language key.
  const [error, setError] = useState<{ text: string; server: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState<string | undefined>();
  // A Turnstile answer is good for one request: a new widget after each try.
  const [widget, setWidget] = useState(0);
  // Kept apart from error: run() clears that one, but a failed check stays until a new widget.
  const [checkFailed, setCheckFailed] = useState(false);
  const onToken = useCallback((t: string | undefined) => { setToken(t); if (t) setCheckFailed(false); }, []);
  const onCheckError = useCallback(() => setCheckFailed(true), []);
  const newWidget = (): void => { setCheckFailed(false); setWidget((w) => w + 1); };

  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof ApiError ? { text: e.message, server: true } : { text: "common.offline", server: false });
    } finally {
      setBusy(false);
      setToken(undefined);
      newWidget();
    }
  };
  const field = (e: FormEvent<HTMLFormElement>, name: string): string => {
    const value = new FormData(e.currentTarget).get(name);
    return typeof value === "string" ? value.trim() : "";
  };
  const signUp = (body: MemberBody): Promise<void> =>
    run(async () => setStep({ kind: "done", done: await submitMember({ ...body, turnstile: token }) }));
  const needsCheck = siteKey !== null && token === undefined;
  const check = (
    <>
      <Turnstile key={widget} siteKey={siteKey} onToken={onToken} onError={onCheckError} />
      {checkFailed && (
        <Message kind="error">
          {t("signup.checkFailed")} <button type="button" className="tcw-btn" onClick={newWidget}>{t("signup.checkRetry")}</button>
        </Message>
      )}
    </>
  );
  const note = (
    <details className="note">
      <summary>{t("signup.note")}</summary>
      <textarea name="note" maxLength={500} rows={2} aria-label={t("signup.note")} />
    </details>
  );
  // Back keeps what was typed: the address goes back into its field. Steps after a request have no way back.
  const previous = (): (() => void) | undefined => {
    if (step.kind === "pick" || step.kind === "guest") {
      const email = step.email;
      return () => setStep({ kind: "email", email });
    }
    if (step.kind === "email" && devicePersons.length > 0) return () => setStep({ kind: "who" });
    return step.kind === "who" || step.kind === "email" ? onBack : undefined;
  };
  const back = previous();
  const bar = (label: string, disabled: boolean): JSX.Element => (
    <div className="sheet__bar">
      {back && (
        <button type="button" className="tcw-btn" disabled={busy} onClick={() => { setError(null); back(); }}>
          <span aria-hidden="true">← </span>{t("common.back")}
        </button>
      )}
      <button type="submit" className="tcw-btn tcw-btn--primary big" disabled={disabled}>{label}</button>
    </div>
  );

  const root = useRef<HTMLDivElement>(null);
  useEffect(() => focusFirst(root.current), [step.kind]);
  return (
    <div className="signup" ref={root}>
      <div className="signup__what">{summary}</div>
      {notice && step.kind !== "done" && <Message kind="info">{notice}</Message>}

      {step.kind === "who" && (
        <form onSubmit={(e) => { e.preventDefault(); const id = Number(field(e, "person")); if (id) void signUp({ personId: id, note: field(e, "note") || undefined }); else setStep({ kind: "email" }); }}>
          <fieldset className="choices">
            <legend>{t("signup.who")}</legend>
            {devicePersons.map((p, i) => (
              <label key={p.id} className="choice"><input type="radio" name="person" value={p.id} defaultChecked={i === 0} /> {p.label}</label>
            ))}
            <label className="choice"><input type="radio" name="person" value="" /> {t("signup.someoneElse")}</label>
          </fieldset>
          {note}
          {bar(t("signup.submit"), busy)}
        </form>
      )}

      {step.kind === "email" && (
        <form onSubmit={(e) => { e.preventDefault(); const email = field(e, "email"); void run(async () => { const r = await api.lookup(email, token); setStep(r.persons.length ? { kind: "pick", email, persons: r.persons } : { kind: "guest", email }); }); }}>
          <label className="field"><span>{t("signup.email")}</span>
            <input name="email" type="email" autoComplete="email" inputMode="email" required maxLength={200} defaultValue={step.email} />
          </label>
          <p className="hint">{t("signup.emailHint")}</p>
          {check}
          {bar(t("common.next"), busy || needsCheck)}
        </form>
      )}

      {step.kind === "pick" && (
        <form onSubmit={(e) => { e.preventDefault(); void signUp({ personId: Number(field(e, "person")), email: step.email, note: field(e, "note") || undefined, remember: new FormData(e.currentTarget).get("remember") === "on" }); }}>
          <fieldset className="choices">
            <legend>{t("signup.whoAreYou")}</legend>
            {step.persons.map((p, i) => (
              <label key={p.id} className="choice"><input type="radio" name="person" value={p.id} defaultChecked={i === 0} required /> {p.label}</label>
            ))}
          </fieldset>
          <label className="switch-row"><input type="checkbox" name="remember" role="switch" defaultChecked /> {t("signup.remember")}</label>
          {note}
          <p className="hint">{t("signup.confirmTo", { email: step.email })}</p>
          {check}
          {bar(t("signup.submit"), busy || needsCheck)}
        </form>
      )}

      {step.kind === "guest" && (
        <form onSubmit={(e) => {
          e.preventDefault();
          const body = { firstName: field(e, "first"), lastName: field(e, "last"), email: field(e, "email"), note: field(e, "note") || undefined };
          void run(async () => {
            const r = await submitGuest({ ...body, turnstile: token });
            if (r.choices.length > 0) setStep({ kind: "match", handle: r.handle, choices: r.choices });
            // startGuest already mailed the link when nobody of that name is known.
            else setStep({ kind: "mailbox", handle: r.handle, recovery: false });
          });
        }}>
          <Message kind="info">{t("signup.guestIntro")}{guestNotice ? ` ${guestNotice}` : ""}</Message>
          <label className="field">{t("signup.firstName")}<input name="first" required maxLength={60} autoComplete="given-name" /></label>
          <label className="field">{t("signup.lastName")}<input name="last" required maxLength={60} autoComplete="family-name" /></label>
          <label className="field">{t("signup.email")}<input name="email" type="email" required maxLength={200} defaultValue={step.email} autoComplete="email" /></label>
          {note}
          <p className="hint">{t("signup.guestPrivacy")}</p>
          {check}
          {bar(t("common.next"), busy || needsCheck)}
        </form>
      )}

      {step.kind === "match" && (
        <div className="match reveal">
          <p>{t("signup.matchQuestion")}</p>
          {step.choices.map((masked, i) => (
            <button key={masked + i} type="button" className="tcw-btn big" disabled={busy}
              onClick={() => void run(async () => { await api.guestRecover(step.handle, i); setStep({ kind: "mailbox", handle: null, recovery: true }); })}>
              {t("signup.matchYes", { email: masked })}
            </button>
          ))}
          <button type="button" className="tcw-btn big" disabled={busy}
            onClick={() => void run(async () => { await api.guestSend(step.handle); setStep({ kind: "mailbox", handle: step.handle, recovery: false }); })}>
            {t("signup.matchNo")}
          </button>
        </div>
      )}

      {/* Not registered yet: the link in the mail does that. */}
      {step.kind === "mailbox" && <Mailbox handle={step.handle} recovery={step.recovery} onClose={() => onDone(false)} />}

      {step.kind === "done" && (
        <div className="done reveal">
          <p className="done__title" tabIndex={-1}>{step.done.count === undefined ? t(step.done.title) : tp(step.done.title, step.done.count)}</p>
          {step.done.lines.map((line) => <p key={line}>{line}</p>)}
          {!step.done.failed && <p>{t("signup.mailFollows")}</p>}
          {!step.done.failed && step.done.verifyMail && <p>{t("signup.verifyMail")}</p>}
          {!step.done.failed && <p className="hint">{t("mailbox.nothing")}</p>}
          <div className="sheet__bar"><button type="button" className="tcw-btn big" onClick={() => onDone(!step.done.failed)}>{t("signup.finish")}</button></div>
        </div>
      )}

      {error && <Message kind="error">{error.server ? serverText(error.text) : t(error.text)}</Message>}
    </div>
  );
}

/** "Schau in dein Postfach", with a resend after 60 s for the guest link. */
function Mailbox({ handle, recovery, onClose }: Readonly<{ handle: string | null; recovery: boolean; onClose: () => void }>): JSX.Element {
  const { t } = useI18n();
  const [wait, setWait] = useState(60);
  const [sent, setSent] = useState<boolean | null>(null);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  return (
    <div className="mailbox reveal">
      <p className="done__title" tabIndex={-1}>{t("mailbox.title")}</p>
      <p>{recovery ? t("mailbox.recovery") : t("mailbox.guest")}</p>
      {handle && (
        <button type="button" className="tcw-btn" disabled={wait > 0}
          onClick={() => { setWait(60); setSent(null); void api.guestSend(handle).then(() => setSent(true), () => setSent(false)); }}>
          {wait > 0 ? t("mailbox.resendIn", { n: wait }) : t("mailbox.resend")}
        </button>
      )}
      {sent === true && <p className="hint">{t("mailbox.sent")}</p>}
      {sent === false && <Message kind="error">{t("mailbox.sendFailed")}</Message>}
      <p className="hint">{t("mailbox.nothing")}</p>
      <div className="sheet__bar"><button type="button" className="tcw-btn big" onClick={onClose}>{t("common.close")}</button></div>
    </div>
  );
}
