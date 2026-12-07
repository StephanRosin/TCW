/**
 * German mail texts of the Helfer app (C4a). Each mail is a list of blocks rendered as plain text and as
 * simple HTML. Mails a stranger can trigger (guest, recovery, extra address) never contain typed text
 * (name, note, address): only admin-written event data and our own wording.
 */
import type { OutgoingMail } from "../../mail/transport.js";

export type Block = string | { link: string; label: string };

/** One assignment as the mail shows it. */
export interface Assignment {
  event: string;
  /** "Samstag, 12. Juni 2027" */
  date: string;
  /** "Bar, 09:00–13:00", or the reported availability in collect mode. */
  what: string;
}

const FOOTER = "TC Waidberg";

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export function render(to: string, subject: string, blocks: Block[]): OutgoingMail {
  const all: Block[] = [...blocks, FOOTER];
  const text = all.map((b) => (typeof b === "string" ? b : `${b.label}:\n${b.link}`)).join("\n\n");
  const html = all.map((b) => (typeof b === "string"
    ? `<p>${escapeHtml(b).replaceAll("\n", "<br>")}</p>`
    : `<p><a href="${escapeHtml(b.link)}">${escapeHtml(b.label)}</a></p>`)).join("\n");
  return { to, subject, text, html: `<!doctype html><html lang="de"><body>${html}</body></html>` };
}

const details = (a: Assignment): string => `${a.event}\n${a.date}\n${a.what}`;
const hello = (firstName: string): string => `Hallo ${firstName}`;

export function signupConfirmation(to: string, firstName: string, a: Assignment, waitlisted: boolean, manage: string, notMe: string): OutgoingMail {
  return render(to, `${waitlisted ? "Reserveliste" : "Angemeldet"}: ${a.event}, ${a.date}`, [
    hello(firstName),
    waitlisted
      ? "Der Einsatz ist voll. Du stehst auf der Reserveliste und bekommst eine Mail, sobald ein Platz frei wird:"
      : "Du bist für diesen Einsatz eingetragen:",
    details(a),
    { link: manage, label: "Anmeldung ansehen oder abmelden" },
    "Hast du dich nicht selbst angemeldet? Mit diesem Link tragen wir dich wieder aus.",
    { link: notMe, label: "Das war ich nicht" },
  ]);
}

/** Two days before: all of the person's shifts that day, each with its manage link. */
export function reminder(to: string, firstName: string, items: { assignment: Assignment; manage: string }[]): OutgoingMail {
  const first = items[0]!.assignment;
  return render(to, `Erinnerung: ${first.event}, ${first.date}`, [
    hello(firstName),
    items.length === 1 ? `Am ${first.date} hilfst du hier mit:` : `Am ${first.date} hilfst du an mehreren Einsätzen mit:`,
    ...items.flatMap((item) => [details(item.assignment), { link: item.manage, label: "Anmeldung ansehen oder abmelden" }]),
    "Kannst du nicht? Dann melde dich bitte ab, damit jemand anderes einspringen kann.",
  ]);
}

export function promoted(to: string, firstName: string, a: Assignment, manage: string): OutgoingMail {
  return render(to, `Nachgerückt: ${a.event}, ${a.date}`, [
    hello(firstName),
    "Ein Platz ist frei geworden. Du bist von der Reserveliste nachgerückt und jetzt eingetragen:",
    details(a),
    "Kannst du nicht mehr? Dann melde dich bitte ab, damit die nächste Person nachrücken kann.",
    { link: manage, label: "Anmeldung ansehen oder abmelden" },
  ]);
}

export function assignment(to: string, firstName: string, a: Assignment, manage: string): OutgoingMail {
  return render(to, `Deine Einteilung: ${a.event}, ${a.date}`, [
    hello(firstName),
    "Die Einsatzleitung hat dich eingeteilt:",
    details(a),
    "Kannst du doch nicht? Dann melde dich bitte ab, damit die Einsatzleitung umplanen kann.",
    { link: manage, label: "Anmeldung ansehen oder abmelden" },
  ]);
}

/** A published assignment moved (or was taken back: the helper stays registered for the day). */
export function assignmentChange(to: string, firstName: string, a: Assignment, assigned: boolean, manage: string): OutgoingMail {
  return render(to, `Geänderte Einteilung: ${a.event}, ${a.date}`, [
    hello(firstName),
    assigned ? "Deine Einteilung hat sich geändert. Neu bist du hier eingeteilt:" : "Die Einsatzleitung hat deine Einteilung zurückgenommen. Du bleibst für den Tag gemeldet:",
    details(a),
    { link: manage, label: "Anmeldung ansehen oder abmelden" },
  ]);
}

export function cancelled(to: string, firstName: string, a: Assignment): OutgoingMail {
  return render(to, `Abgemeldet: ${a.event}, ${a.date}`, [
    hello(firstName),
    "Du bist von diesem Einsatz abgemeldet:",
    details(a),
    "Falls das ein Versehen war, kannst du dich auf der Helferseite wieder anmelden, solange es Plätze hat.",
  ]);
}

export function verifyDevice(to: string, link: string): OutgoingMail {
  return render(to, "Gerät bestätigen", [
    "Mit diesem Link merkt sich dein Gerät, wer du bist. Danach kannst du dich ohne Adresse anmelden und deine Einsätze sehen. Der Link gilt 24 Stunden.",
    { link, label: "Gerät bestätigen" },
    "Hast du das nicht angefordert, kannst du diese Mail ignorieren.",
  ]);
}

export function guestVerify(to: string, a: Assignment | null, link: string): OutgoingMail {
  return render(to, "Adresse bestätigen", [
    "Bitte bestätige deine Adresse. Danach tragen wir deine Anmeldung ein" + (a ? ":" : "."),
    ...(a ? [details(a)] : []),
    { link, label: "Adresse bestätigen und anmelden" },
    "Der Link gilt 24 Stunden. Hast du dich nicht angemeldet, kannst du diese Mail ignorieren. Ohne Bestätigung speichern wir nichts.",
  ]);
}

export function recovery(to: string, a: Assignment | null, link: string): OutgoingMail {
  return render(to, "Anmeldung als Helfer bestätigen", [
    "Jemand hat sich mit deinem Namen für einen Helfereinsatz angemeldet, aber eine Adresse angegeben, die wir nicht kennen. Darum schicken wir den Link an diese Adresse" + (a ? ":" : "."),
    ...(a ? [details(a)] : []),
    "Warst du das? Mit dem Link wirst du eingetragen. Der Link gilt 24 Stunden.",
    { link, label: "Ja, das war ich" },
    "Warst du es nicht, ignoriere diese Mail. Es wird nichts eingetragen.",
  ]);
}

export function addEmail(to: string, link: string): OutgoingMail {
  return render(to, "Zusätzliche Adresse bestätigen", [
    "Mit diesem Link erkennen wir dich künftig auch unter dieser Adresse. Der Link gilt 24 Stunden.",
    { link, label: "Adresse bestätigen" },
    "Hast du das nicht angefordert, kannst du diese Mail ignorieren.",
  ]);
}

/** Admin login link (packages/auth mints it; sent directly, not through the outbox). */
export function adminMagicLink(to: string, link: string): OutgoingMail {
  return render(to, "Anmeldung TCW-Admin", [
    "Mit diesem Link meldest du dich im TCW-Admin an. Er gilt 15 Minuten und nur einmal.",
    { link, label: "Im TCW-Admin anmelden" },
    "Hast du keine Anmeldung angefordert, kannst du diese Mail ignorieren.",
  ]);
}
