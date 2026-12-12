import { useEffect, useState, type JSX } from "react";
import { api, ApiError, type MemberRegistration, type PendingPreview } from "./api.js";
import { Registration, registrationWhen, WHOLE_DAY } from "./My.js";
import { useI18n } from "@tcw/tournament-ui";
import { useFormat, useServerText } from "./format.js";
import { ConfirmButton, Message } from "./ui.js";

/** Link purposes with a confirm page; texts under "link.<purpose>.title|text|button|done". Nothing changes until the button is pressed (POST). */
const PAGES = new Set(["verify_device", "not_me", "guest_verify", "recovery", "add_email"]);

type State =
  | { kind: "loading" }
  | { kind: "invalid" }
  | { kind: "ready"; label: string | null; registration: MemberRegistration | null; preview: PendingPreview | null; existingLabels: string[]; alreadyKnown: boolean }
  // Keys and server messages, not texts: they are translated at render, so a language switch reaches them.
  | { kind: "done"; label: string | null; addedToExisting: boolean; signup?: { status?: string; error?: string }; offer?: { personId: number; email: string } }
  | { kind: "error"; key: string; server?: string };

/** Management link: the registration with "Austragen" while the cutoff allows it. */
function Manage({ r, token, onDone }: Readonly<{ r: MemberRegistration | null; token: string; onDone: () => void }>): JSX.Element {
  const { t } = useI18n();
  const f = useFormat();
  if (!r) return <Message kind="info">{t("link.gone")}</Message>;
  const live = r.status === "registered" || r.status === "waitlisted";
  const when = registrationWhen(r, t, f);
  const ctx = `${r.event} · ${f.dateText(r.day)} · ${when}`;
  const action = r.cancellable && live
    ? <ConfirmButton label={r.status === "waitlisted" ? t("reg.leaveReserve") : t("reg.cancel")}
        confirm={r.status === "waitlisted" ? t("reg.leaveReserveConfirm") : t("reg.cancelConfirm")}
        context={ctx} danger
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

/** Read-only event/date/shift preview for guest_verify and recovery links. */
function PendingSummary({ preview }: Readonly<{ preview: PendingPreview }>): JSX.Element {
  const { t } = useI18n();
  const f = useFormat();
  const when = preview.shift
    ? `${preview.shift.label}, ${f.time(preview.shift.starts, preview.shift.ends)}`
    : preview.availability
      ? t("reg.availabilityPlanFollows", { availability: preview.availability === WHOLE_DAY ? t("collect.wholeDay") : preview.availability })
      : t("reg.planFollows");
  return (
    <div className="link-preview">
      <strong className="link-preview__event">{preview.event}</strong>
      <span className="link-preview__when">{f.dateText(preview.day)} · {when}</span>
    </div>
  );
}

export function LinkPage({ purpose, token }: Readonly<{ purpose: string; token: string }>): JSX.Element {
  const { t, locale } = useI18n();
  const serverText = useServerText();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const text = (part: string, params?: Record<string, string>): string => t(`link.${purpose}.${part}`, params);
  const load = (): void => {
    if (!token || (purpose !== "manage" && !PAGES.has(purpose))) return setState({ kind: "invalid" });
    void api.inspect(purpose, token).then(
      (r) => setState(r.valid
        ? { kind: "ready", label: r.label ?? null, registration: r.registration ?? null, preview: r.preview ?? null, existingLabels: r.existingLabels ?? [], alreadyKnown: r.alreadyKnown ?? false }
        : { kind: "invalid" }),
      () => setState({ kind: "error", key: "common.offlineReload" }),
    );
  };
  useEffect(load, [purpose, token]);

  if (state.kind === "loading") return <div className="skeleton" aria-busy="true" />;
  if (state.kind === "invalid") {
    return (
      <section className="panel">
        <Message kind="info">{t("link.invalid")}</Message>
        {purpose === "verify_device" && (
          <p><a className="tcw-btn tcw-btn--primary" href="/einsaetze">{t("link.requestNew")}</a></p>
        )}
        {purpose !== "verify_device" && (
          <p><a className="tcw-btn tcw-btn--arrow" href="/">{t("my.toEvents")}</a></p>
        )}
      </section>
    );
  }
  if (state.kind === "error") return <Message kind="error">{state.server ? serverText(state.server) : t(state.key)}</Message>;

  if (purpose === "manage") {
    if (state.kind === "done") return <Message kind="success">{t("link.cancelled")}</Message>;
    return <Manage r={state.kind === "ready" ? state.registration : null} token={token}
      onDone={() => setState({ kind: "done", label: null, addedToExisting: false })} />;
  }

  const addingProfile = purpose === "verify_device" && state.kind === "ready" && state.existingLabels.length > 0 && !state.alreadyKnown;
  const confirm = async (): Promise<void> => {
    setBusy(true);
    try {
      const r = await api.redeem(purpose, token);
      if (!r.ok) return setState({ kind: "invalid" });
      setState({
        kind: "done",
        label: state.kind === "ready" ? state.label : null,
        addedToExisting: addingProfile,
        signup: r.signup,
        offer: r.offerEmail && r.personId ? { personId: r.personId, email: r.offerEmail } : undefined,
      });
    } catch (e) {
      setState({ kind: "error", key: "common.offline", server: e instanceof ApiError ? e.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  if (state.kind === "done") {
    return <Redeemed purpose={purpose} label={state.label} addedToExisting={state.addedToExisting} signup={state.signup} offer={state.offer} />;
  }
  const existingText = state.existingLabels.length > 0
    ? new Intl.ListFormat(locale, { type: "conjunction" }).format(state.existingLabels)
    : "";
  const buttonLabel = addingProfile ? t("link.verify_device.buttonAdd") : text("button");
  return (
    <section className="panel">
      <h2 className="section-title">{text("title")}</h2>
      {state.preview && <PendingSummary preview={state.preview} />}
      <p>{state.label ? text("text", { label: state.label }) : text("textNoLabel")}</p>
      {addingProfile && state.label && (
        <Message kind="info">{t("link.verify_device.addExisting", { existing: existingText, label: state.label })}</Message>
      )}
      {purpose === "verify_device" && <p className="hint">{t("link.verify_device.browserHint")}</p>}
      <div className="panel__bar">
        <button type="button" className="tcw-btn tcw-btn--primary big" disabled={busy} onClick={() => void confirm()}>{buttonLabel}</button>
      </div>
    </section>
  );
}

/** The confirmed link: its text, plus the sign-up it carried (composed here, so a language switch reaches it). */
function Redeemed({ purpose, label, addedToExisting, signup, offer }: Readonly<{
  purpose: string; label: string | null; addedToExisting: boolean; signup?: { status?: string; error?: string }; offer?: { personId: number; email: string };
}>): JSX.Element {
  const { t } = useI18n();
  const serverText = useServerText();
  let done = addedToExisting && label
    ? t("link.verify_device.doneAdded", { label })
    : label && purpose === "verify_device"
      ? t("link.verify_device.doneLabel", { label })
      : t(`link.${purpose}.done`);
  if (signup?.status) done += ` ${signup.status === "waitlisted" ? t("signup.doneReserve") : t("signup.doneIn")}`;
  if (signup?.error) done += ` ${t("link.signupFailed", { error: serverText(signup.error) })}`;
  return (
    <section className="panel">
      <Message kind="success">{done}</Message>
      {offer && <OfferEmail {...offer} />}
      <div className="panel__bar">
        <a className="tcw-btn tcw-btn--primary tcw-btn--arrow big" href="/einsaetze">{t("nav.mine")}</a>
      </div>
    </section>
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
