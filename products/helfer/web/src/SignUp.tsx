import { useCallback, useEffect, useState, type FormEvent, type JSX } from "react";
import { api, ApiError, type MemberEvent, type MemberShift, type PersonChoice } from "./api.js";
import { dateText } from "./format.js";
import { Message, Turnstile } from "./ui.js";

type Step =
  | { kind: "who" }
  | { kind: "email" }
  | { kind: "pick"; email: string; persons: PersonChoice[] }
  | { kind: "guest"; email: string }
  | { kind: "match"; handle: string; choices: string[] }
  | { kind: "mailbox"; handle: string | null; recovery: boolean }
  | { kind: "done"; status: string; verifyMail: boolean };

interface Props { event: MemberEvent; day: string; shift: MemberShift; devicePersons: PersonChoice[]; siteKey: string | null; onDone: () => void }

/** Sign-up in the sheet: a known device picks a person; otherwise address → person, or the guest form. */
export function SignUp({ event, day, shift, devicePersons, siteKey, onDone }: Props): JSX.Element {
  const [step, setStep] = useState<Step>(devicePersons.length > 0 ? { kind: "who" } : { kind: "email" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState<string | undefined>();
  // A Turnstile answer is good for one request: a new widget after each try.
  const [widget, setWidget] = useState(0);
  const onToken = useCallback((t: string | undefined) => setToken(t), []);
  const full = shift.taken >= shift.max || shift.waitlist > 0;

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
  const field = (e: FormEvent<HTMLFormElement>, name: string): string => String(new FormData(e.currentTarget).get(name) ?? "").trim();
  const signUp = (body: { personId: number; email?: string; note?: string; remember?: boolean }): Promise<void> =>
    run(async () => {
      const r = await api.signup({ ...body, shiftId: shift.id, turnstile: token });
      setStep({ kind: "done", status: r.status, verifyMail: r.verifyMail });
    });
  const needsCheck = siteKey !== null && token === undefined;
  const check = <Turnstile key={widget} siteKey={siteKey} onToken={onToken} />;
  const note = (
    <details className="note">
      <summary>Bemerkung (optional)</summary>
      <textarea name="note" maxLength={500} rows={2} />
    </details>
  );

  return (
    <div className="signup">
      <p className="signup__what">
        <strong>{event.name}</strong><br />
        {dateText(day)} · {shift.label}, {shift.starts}–{shift.ends}
      </p>
      {full && step.kind !== "done" && <Message kind="info">Dieser Einsatz ist voll. Du kommst auf die Reserveliste und rückst automatisch nach, wenn ein Platz frei wird.</Message>}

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
          <div className="sheet__bar"><button className="tcw-btn tcw-btn--primary big" disabled={busy}>Schild aufhängen</button></div>
        </form>
      )}

      {step.kind === "email" && (
        <form onSubmit={(e) => { e.preventDefault(); const email = field(e, "email"); void run(async () => { const r = await api.lookup(email, token); setStep(r.persons.length ? { kind: "pick", email, persons: r.persons } : { kind: "guest", email }); }); }}>
          <label className="field">E-Mail-Adresse
            <input name="email" type="email" autoComplete="email" inputMode="email" required maxLength={200} />
          </label>
          <p className="hint">Die Adresse, die der Club von dir hat. Wir zeigen dir dann, wer dazu gehört.</p>
          {check}
          <div className="sheet__bar"><button className="tcw-btn tcw-btn--primary big" disabled={busy || needsCheck}>Weiter</button></div>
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
          <div className="sheet__bar"><button className="tcw-btn tcw-btn--primary big" disabled={busy || needsCheck}>Schild aufhängen</button></div>
        </form>
      )}

      {step.kind === "guest" && (
        <form onSubmit={(e) => {
          e.preventDefault();
          const body = { firstName: field(e, "first"), lastName: field(e, "last"), email: field(e, "email"), note: field(e, "note") || undefined };
          void run(async () => {
            const r = await api.guest({ ...body, shiftId: shift.id, turnstile: token });
            if (r.choices.length > 0) setStep({ kind: "match", handle: r.handle, choices: r.choices });
            else { await api.guestSend(r.handle); setStep({ kind: "mailbox", handle: r.handle, recovery: false }); }
          });
        }}>
          <Message kind="info">Diese Adresse kennen wir nicht. Du kannst dich als Gast anmelden.</Message>
          <label className="field">Vorname<input name="first" required maxLength={60} autoComplete="given-name" /></label>
          <label className="field">Nachname<input name="last" required maxLength={60} autoComplete="family-name" /></label>
          <label className="field">E-Mail-Adresse<input name="email" type="email" required maxLength={200} defaultValue={step.email} autoComplete="email" /></label>
          {note}
          <p className="hint">Wir speichern Name und Adresse nur für die Helfereinsätze des Clubs. Ohne Bestätigung per Link speichern wir nichts.</p>
          {check}
          <div className="sheet__bar"><button className="tcw-btn tcw-btn--primary big" disabled={busy || needsCheck}>Weiter</button></div>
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
          <p className="done__title">{step.status === "waitlisted" ? "Du stehst auf der Reserveliste." : "Du bist eingetragen."}</p>
          <p>Die Bestätigung kommt per Mail, mit einem Link zum Abmelden.</p>
          {step.verifyMail && <p>Wir haben dir zusätzlich einen Link geschickt. Damit erkennt dich dieses Gerät beim nächsten Mal.</p>}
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
  const [sent, setSent] = useState(false);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  return (
    <div className="mailbox reveal">
      <p className="done__title">Schau in dein Postfach.</p>
      <p>{recovery
        ? "Wir haben einen Link an die Adresse geschickt, die der Club von dir hat. Mit dem Link wirst du eingetragen."
        : "Wir haben dir einen Link geschickt. Erst mit dem Link bist du eingetragen. Er gilt 24 Stunden."}</p>
      {handle && (
        <button type="button" className="tcw-btn" disabled={wait > 0}
          onClick={() => { setWait(60); setSent(false); void api.guestSend(handle).then(() => setSent(true), () => setSent(false)); }}>
          {wait > 0 ? `Nochmals senden (in ${wait} s)` : "Nochmals senden"}
        </button>
      )}
      {sent && <p className="hint">Gesendet.</p>}
      <p className="hint">Kommt nichts an? Schau im Spam-Ordner nach oder melde dich beim Vorstand.</p>
    </div>
  );
}
