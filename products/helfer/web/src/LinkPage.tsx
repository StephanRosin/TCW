import { useEffect, useState, type JSX } from "react";
import { api, ApiError, type MemberRegistration } from "./api.js";
import { Registration } from "./My.js";
import { ConfirmButton, Message } from "./ui.js";

/** What each link page says and its one button. Nothing changes until the button is pressed (POST). */
const PAGES: Record<string, { title: string; text: (label: string | null) => string; button: string; done: string }> = {
  verify_device: {
    title: "Gerät bestätigen", button: "Gerät bestätigen",
    text: (l) => `Dieses Gerät merkt sich, dass du ${l ?? "du"} bist. Danach kannst du dich ohne Adresse anmelden und deine Einsätze sehen.`,
    done: "Erledigt. Dieses Gerät kennt dich jetzt.",
  },
  not_me: {
    title: "Das war ich nicht", button: "Anmeldung zurückziehen",
    text: (l) => `Jemand hat ${l ?? "dich"} für einen Helfereinsatz angemeldet. Warst du das nicht, ziehen wir die Anmeldung zurück.`,
    done: "Die Anmeldung ist zurückgezogen. Danke für den Hinweis.",
  },
  guest_verify: {
    title: "Adresse bestätigen", button: "Adresse bestätigen und anmelden",
    text: () => "Mit dem Knopf bestätigst du deine Adresse. Danach tragen wir deine Anmeldung ein, und dieses Gerät erkennt dich.",
    done: "Deine Adresse ist bestätigt.",
  },
  recovery: {
    title: "Anmeldung bestätigen", button: "Ja, das war ich",
    text: (l) => `Jemand hat sich als ${l ?? "Mitglied"} für einen Helfereinsatz angemeldet. Warst du das, wirst du mit dem Knopf eingetragen.`,
    done: "Danke, du bist erkannt.",
  },
  add_email: {
    title: "Zusätzliche Adresse", button: "Adresse bestätigen",
    text: () => "Mit dem Knopf erkennen wir dich künftig auch unter dieser Adresse.",
    done: "Die Adresse ist bestätigt.",
  },
};

type State =
  | { kind: "loading" }
  | { kind: "invalid" }
  | { kind: "ready"; label: string | null; registration: MemberRegistration | null }
  | { kind: "done"; text: string; offer?: { personId: number; email: string } }
  | { kind: "error"; text: string };

/** Management link: the registration with "Austragen" while the cutoff allows it. */
function Manage({ r, token, onDone }: Readonly<{ r: MemberRegistration | null; token: string; onDone: () => void }>): JSX.Element {
  if (!r) return <Message kind="info">Diese Anmeldung gibt es nicht mehr.</Message>;
  const live = r.status === "registered" || r.status === "waitlisted";
  const action = r.cancellable && live
    ? <ConfirmButton label={r.status === "waitlisted" ? "Von der Reserve nehmen" : "Austragen"} confirm="Ja, austragen" danger
        onConfirm={async () => { await api.linkCancel(token, r.id); onDone(); }} />
    : undefined;
  return (
    <section className="panel">
      <h2 className="section-title">Deine Anmeldung</h2>
      <ul className="regs"><Registration r={r} action={action} /></ul>
      {!r.cancellable && r.status === "registered" && <p className="hint">Austragen ist nicht mehr möglich. Bitte beim Vorstand melden.</p>}
    </section>
  );
}

export function LinkPage({ purpose, token }: Readonly<{ purpose: string; token: string }>): JSX.Element {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const page = PAGES[purpose];
  const load = (): void => {
    if (!token || (purpose !== "manage" && !page)) return setState({ kind: "invalid" });
    void api.inspect(purpose, token).then(
      (r) => setState(r.valid ? { kind: "ready", label: r.label ?? null, registration: r.registration ?? null } : { kind: "invalid" }),
      () => setState({ kind: "error", text: "Keine Verbindung. Bitte die Seite neu laden." }),
    );
  };
  useEffect(load, [purpose, token]);

  if (state.kind === "loading") return <div className="skeleton" aria-busy="true" />;
  if (state.kind === "invalid") return <Message kind="info">Dieser Link ist abgelaufen oder wurde schon benutzt.</Message>;
  if (state.kind === "error") return <Message kind="error">{state.text}</Message>;

  if (purpose === "manage") {
    if (state.kind === "done") return <Message kind="success">{state.text}</Message>;
    return <Manage r={state.kind === "ready" ? state.registration : null} token={token}
      onDone={() => setState({ kind: "done", text: "Du bist ausgetragen. Die Bestätigung kommt per Mail." })} />;
  }

  const confirm = async (): Promise<void> => {
    setBusy(true);
    try {
      const r = await api.redeem(purpose, token);
      if (!r.ok) return setState({ kind: "invalid" });
      let text = page!.done;
      if (r.signup?.status) text += r.signup.status === "waitlisted" ? " Du stehst auf der Reserveliste." : " Du bist eingetragen.";
      if (r.signup?.error) text += ` Die Anmeldung ging nicht: ${r.signup.error}`;
      setState({ kind: "done", text, offer: r.offerEmail && r.personId ? { personId: r.personId, email: r.offerEmail } : undefined });
    } catch (e) {
      setState({ kind: "error", text: e instanceof ApiError ? e.message : "Keine Verbindung. Bitte nochmals versuchen." });
    } finally {
      setBusy(false);
    }
  };

  if (state.kind === "done") {
    return (
      <>
        <Message kind="success">{state.text}</Message>
        {state.offer && <OfferEmail {...state.offer} />}
        <p><a className="tcw-btn tcw-btn--arrow" href="/einsaetze">Meine Einsätze</a></p>
      </>
    );
  }
  return (
    <section className="panel">
      <h2 className="section-title">{page!.title}</h2>
      <p>{page!.text(state.label)}</p>
      <div className="sheet__bar"><button type="button" className="tcw-btn tcw-btn--primary big" disabled={busy} onClick={() => void confirm()}>{page!.button}</button></div>
    </section>
  );
}

/** After a name-match recovery: also recognise the address the person typed? */
function OfferEmail({ personId, email }: { personId: number; email: string }): JSX.Element {
  const [state, setState] = useState<"ask" | "sent" | "error">("ask");
  if (state === "sent") return <Message kind="info">Wir haben einen Link an {email} geschickt. Mit ihm bestätigst du die Adresse.</Message>;
  return (
    <section className="panel reveal">
      <p>Diese Adresse ({email}) künftig auch erkennen?</p>
      <button type="button" className="tcw-btn" onClick={() => void api.addEmail(personId, email).then(() => setState("sent"), () => setState("error"))}>Ja, Link an diese Adresse</button>
      {state === "error" && <Message kind="error">Das hat nicht geklappt.</Message>}
    </section>
  );
}
