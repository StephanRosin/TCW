import { useCallback, useEffect, useRef, useState, type FormEvent, type JSX, type ReactNode } from "react";
import { api, ApiError, type PersonChoice } from "./api.js";
import { focusFirst, Message, Turnstile } from "./ui.js";

type Step =
  | { kind: "who" }
  | { kind: "email" }
  | { kind: "pick"; email: string; persons: PersonChoice[] }
  | { kind: "guest"; email: string }
  | { kind: "match"; handle: string; choices: string[] }
  | { kind: "mailbox"; handle: string | null; recovery: boolean }
  | { kind: "done"; done: Done };

/** What the sign-up says afterwards. */
export interface Done { title: string; lines: string[]; verifyMail: boolean }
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
  onDone: () => void;
}

/** Sign-up in the sheet: a known device picks a person; otherwise address → person, or the guest form. */
export function SignUp({ summary, notice, guestNotice, devicePersons, siteKey, submitMember, submitGuest, onDone }: Readonly<Props>): JSX.Element {
  const [step, setStep] = useState<Step>(devicePersons.length > 0 ? { kind: "who" } : { kind: "email" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState<string | undefined>();
  // A Turnstile answer is good for one request: a new widget after each try.
  const [widget, setWidget] = useState(0);
  const onToken = useCallback((t: string | undefined) => setToken(t), []);

  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Keine Verbindung. Bitte nochmals versuchen.");
    } finally {
      setBusy(false);
      setToken(undefined);
      setWidget((w) => w + 1);
    }
  };
  const field = (e: FormEvent<HTMLFormElement>, name: string): string => {
    const value = new FormData(e.currentTarget).get(name);
    return typeof value === "string" ? value.trim() : "";
  };
  const signUp = (body: MemberBody): Promise<void> =>
    run(async () => setStep({ kind: "done", done: await submitMember({ ...body, turnstile: token }) }));
  const needsCheck = siteKey !== null && token === undefined;
  const check = <Turnstile key={widget} siteKey={siteKey} onToken={onToken} />;
  const note = (
    <details className="note">
      <summary>Bemerkung (optional)</summary>
      <textarea name="note" maxLength={500} rows={2} />
    </details>
  );

  const root = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; } // the sheet focuses the first step itself
    focusFirst(root.current);
  }, [step.kind]);
  return (
    <div className="signup" ref={root}>
      <div className="signup__what">{summary}</div>
      {notice && step.kind !== "done" && <Message kind="info">{notice}</Message>}

      {step.kind === "who" && (
        <form onSubmit={(e) => { e.preventDefault(); const id = Number(field(e, "person")); if (id) void signUp({ personId: id, note: field(e, "note") || undefined }); else setStep({ kind: "email" }); }}>
          <fieldset className="choices">
            <legend>Wer hilft?</legend>
            {devicePersons.map((p, i) => (
              <label key={p.id} className="choice"><input type="radio" name="person" value={p.id} defaultChecked={i === 0} /> {p.label}</label>
            ))}
            <label className="choice"><input type="radio" name="person" value="" /> Jemand anderes</label>
          </fieldset>
          {note}
          <div className="sheet__bar"><button type="submit" className="tcw-btn tcw-btn--primary big" disabled={busy}>Schild aufhängen</button></div>
        </form>
      )}

      {step.kind === "email" && (
        <form onSubmit={(e) => { e.preventDefault(); const email = field(e, "email"); void run(async () => { const r = await api.lookup(email, token); setStep(r.persons.length ? { kind: "pick", email, persons: r.persons } : { kind: "guest", email }); }); }}>
          <label className="field"><span>E-Mail-Adresse</span>
            <input name="email" type="email" autoComplete="email" inputMode="email" required maxLength={200} />
          </label>
          <p className="hint">Die Adresse, die der Club von dir hat. Wir zeigen dir dann, wer dazu gehört.</p>
          {check}
          <div className="sheet__bar"><button type="submit" className="tcw-btn tcw-btn--primary big" disabled={busy || needsCheck}>Weiter</button></div>
        </form>
      )}

      {step.kind === "pick" && (
        <form onSubmit={(e) => { e.preventDefault(); void signUp({ personId: Number(field(e, "person")), email: step.email, note: field(e, "note") || undefined, remember: new FormData(e.currentTarget).get("remember") === "on" }); }}>
          <fieldset className="choices">
            <legend>Wer bist du?</legend>
            {step.persons.map((p, i) => (
              <label key={p.id} className="choice"><input type="radio" name="person" value={p.id} defaultChecked={i === 0} required /> {p.label}</label>
            ))}
          </fieldset>
          <label className="switch-row"><input type="checkbox" name="remember" role="switch" defaultChecked /> Dieses Gerät merken</label>
          {note}
          <p className="hint">Du bekommst eine Bestätigung an {step.email}, mit einem Link zum Abmelden.</p>
          {check}
          <div className="sheet__bar"><button type="submit" className="tcw-btn tcw-btn--primary big" disabled={busy || needsCheck}>Schild aufhängen</button></div>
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
          <Message kind="info">Diese Adresse kennen wir nicht. Du kannst dich als Gast anmelden.{guestNotice ? ` ${guestNotice}` : ""}</Message>
          <label className="field">Vorname<input name="first" required maxLength={60} autoComplete="given-name" /></label>
          <label className="field">Nachname<input name="last" required maxLength={60} autoComplete="family-name" /></label>
          <label className="field">E-Mail-Adresse<input name="email" type="email" required maxLength={200} defaultValue={step.email} autoComplete="email" /></label>
          {note}
          <p className="hint">Wir speichern Name und Adresse nur für die Helfereinsätze des Clubs. Ohne Bestätigung per Link speichern wir nichts.</p>
          {check}
          <div className="sheet__bar"><button type="submit" className="tcw-btn tcw-btn--primary big" disabled={busy || needsCheck}>Weiter</button></div>
        </form>
      )}

      {step.kind === "match" && (
        <div className="match reveal">
          <p>Es gibt bereits ein Mitglied mit diesem Namen. Bist du das?</p>
          {step.choices.map((masked, i) => (
            <button key={masked + i} type="button" className="tcw-btn big" disabled={busy}
              onClick={() => void run(async () => { await api.guestRecover(step.handle, i); setStep({ kind: "mailbox", handle: null, recovery: true }); })}>
              Ja, Link an {masked}
            </button>
          ))}
          <button type="button" className="tcw-btn big" disabled={busy}
            onClick={() => void run(async () => { await api.guestSend(step.handle); setStep({ kind: "mailbox", handle: step.handle, recovery: false }); })}>
            Nein, ich bin Gast
          </button>
        </div>
      )}

      {step.kind === "mailbox" && <Mailbox handle={step.handle} recovery={step.recovery} />}

      {step.kind === "done" && (
        <div className="done reveal">
          <p className="done__title" tabIndex={-1}>{step.done.title}</p>
          {step.done.lines.map((line) => <p key={line}>{line}</p>)}
          <p>Die Bestätigung kommt per Mail, mit einem Link zum Abmelden.</p>
          {step.done.verifyMail && <p>Wir haben dir zusätzlich einen Link geschickt. Damit erkennt dich dieses Gerät beim nächsten Mal.</p>}
          <div className="sheet__bar"><button type="button" className="tcw-btn big" onClick={onDone}>Fertig</button></div>
        </div>
      )}

      {error && <Message kind="error">{error}</Message>}
    </div>
  );
}

/** "Schau in dein Postfach", with a resend after 60 s for the guest link. */
function Mailbox({ handle, recovery }: { handle: string | null; recovery: boolean }): JSX.Element {
  const [wait, setWait] = useState(60);
  const [sent, setSent] = useState<boolean | null>(null);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  return (
    <div className="mailbox reveal">
      <p className="done__title" tabIndex={-1}>Schau in dein Postfach.</p>
      <p>{recovery
        ? "Wir haben einen Link an die Adresse geschickt, die der Club von dir hat. Mit dem Link wirst du eingetragen."
        : "Wir haben dir einen Link geschickt. Erst mit dem Link bist du eingetragen. Er gilt 24 Stunden."}</p>
      {handle && (
        <button type="button" className="tcw-btn" disabled={wait > 0}
          onClick={() => { setWait(60); setSent(null); void api.guestSend(handle).then(() => setSent(true), () => setSent(false)); }}>
          {wait > 0 ? `Nochmals senden (in ${wait} s)` : "Nochmals senden"}
        </button>
      )}
      {sent === true && <p className="hint">Gesendet.</p>}
      {sent === false && <Message kind="error">Das Senden hat nicht geklappt. Zu viele Versuche? Bitte später nochmals oder beim Vorstand melden.</Message>}
      <p className="hint">Kommt nichts an? Schau im Spam-Ordner nach oder melde dich beim Vorstand.</p>
    </div>
  );
}
