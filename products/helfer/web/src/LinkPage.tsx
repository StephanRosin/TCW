import { useEffect, useState, type JSX } from "react";
import { api, ApiError, type MemberRegistration } from "./api.js";
import { Registration } from "./My.js";
import { useI18n } from "@tcw/tournament-ui";
import { useServerText } from "./format.js";
import { ConfirmButton, Message } from "./ui.js";

/** Link purposes with a confirm page; texts under "link.<purpose>.title|text|button|done". Nothing changes until the button is pressed (POST). */
const PAGES = new Set(["verify_device", "not_me", "guest_verify", "recovery", "add_email"]);

type State =
  | { kind: "loading" }
  | { kind: "invalid" }
  | { kind: "ready"; label: string | null; registration: MemberRegistration | null }
  // Keys and server messages, not texts: they are translated at render, so a language switch reaches them.
  | { kind: "done"; signup?: { status?: string; error?: string }; offer?: { personId: number; email: string } }
  | { kind: "error"; key: string; server?: string };

/** Management link: the registration with "Austragen" while the cutoff allows it. */
function Manage({ r, token, onDone }: Readonly<{ r: MemberRegistration | null; token: string; onDone: () => void }>): JSX.Element {
  const { t } = useI18n();
  if (!r) return <Message kind="info">{t("link.gone")}</Message>;
  const live = r.status === "registered" || r.status === "waitlisted";
  const action = r.cancellable && live
    ? <ConfirmButton label={r.status === "waitlisted" ? t("reg.leaveReserve") : t("reg.cancel")} confirm={t("reg.cancelConfirm")} danger
        onConfirm={async () => { await api.linkCancel(token, r.id); onDone(); }} />
    : undefined;
  return (
    <section className="panel">
      <h2 className="section-title">{t("link.yourRegistration")}</h2>
      <ul className="regs"><Registration r={r} action={action} /></ul>
      {!r.cancellable && r.status === "registered" && <p className="hint">{t("reg.cancelTooLate")}</p>}
    </section>
  );
}

export function LinkPage({ purpose, token }: Readonly<{ purpose: string; token: string }>): JSX.Element {
  const { t } = useI18n();
  const serverText = useServerText();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const text = (part: string, params?: Record<string, string>): string => t(`link.${purpose}.${part}`, params);
  const load = (): void => {
    if (!token || (purpose !== "manage" && !PAGES.has(purpose))) return setState({ kind: "invalid" });
    void api.inspect(purpose, token).then(
      (r) => setState(r.valid ? { kind: "ready", label: r.label ?? null, registration: r.registration ?? null } : { kind: "invalid" }),
      () => setState({ kind: "error", key: "common.offlineReload" }),
    );
  };
  useEffect(load, [purpose, token]);

  if (state.kind === "loading") return <div className="skeleton" aria-busy="true" />;
  if (state.kind === "invalid") return <Message kind="info">{t("link.invalid")}</Message>;
  if (state.kind === "error") return <Message kind="error">{state.server ? serverText(state.server) : t(state.key)}</Message>;

  if (purpose === "manage") {
    if (state.kind === "done") return <Message kind="success">{t("link.cancelled")}</Message>;
    return <Manage r={state.kind === "ready" ? state.registration : null} token={token}
      onDone={() => setState({ kind: "done" })} />;
  }

  const confirm = async (): Promise<void> => {
    setBusy(true);
    try {
      const r = await api.redeem(purpose, token);
      if (!r.ok) return setState({ kind: "invalid" });
      setState({ kind: "done", signup: r.signup, offer: r.offerEmail && r.personId ? { personId: r.personId, email: r.offerEmail } : undefined });
    } catch (e) {
      setState({ kind: "error", key: "common.offline", server: e instanceof ApiError ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  if (state.kind === "done") return <Redeemed purpose={purpose} signup={state.signup} offer={state.offer} />;
  return (
    <section className="panel">
      <h2 className="section-title">{text("title")}</h2>
      <p>{state.label ? text("text", { label: state.label }) : text("textNoLabel")}</p>
      <div className="sheet__bar"><button type="button" className="tcw-btn tcw-btn--primary big" disabled={busy} onClick={() => void confirm()}>{text("button")}</button></div>
    </section>
  );
}

/** The confirmed link: its text, plus the sign-up it carried (composed here, so a language switch reaches it). */
function Redeemed({ purpose, signup, offer }: Readonly<Omit<Extract<State, { kind: "done" }>, "kind"> & { purpose: string }>): JSX.Element {
  const { t } = useI18n();
  const serverText = useServerText();
  let done = t(`link.${purpose}.done`);
  if (signup?.status) done += ` ${signup.status === "waitlisted" ? t("signup.doneReserve") : t("signup.doneIn")}`;
  if (signup?.error) done += ` ${t("link.signupFailed", { error: serverText(signup.error) })}`;
  return (
    <>
      <Message kind="success">{done}</Message>
      {offer && <OfferEmail {...offer} />}
      <p><a className="tcw-btn tcw-btn--arrow" href="/einsaetze">{t("nav.mine")}</a></p>
    </>
  );
}

/** After a name-match recovery: also recognise the address the person typed? */
function OfferEmail({ personId, email }: { personId: number; email: string }): JSX.Element {
  const { t } = useI18n();
  const [state, setState] = useState<"ask" | "sent" | "error">("ask");
  if (state === "sent") return <Message kind="info">{t("offer.sent", { email })}</Message>;
  return (
    <section className="panel reveal">
      <p>{t("offer.question", { email })}</p>
      <button type="button" className="tcw-btn" onClick={() => void api.addEmail(personId, email).then(() => setState("sent"), () => setState("error"))}>{t("offer.yes")}</button>
      {state === "error" && <Message kind="error">{t("offer.failed")}</Message>}
    </section>
  );
}
