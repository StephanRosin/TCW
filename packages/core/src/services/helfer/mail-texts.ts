/**
 * Mail texts of the Helfer app (C4a) in the four app languages; the worker picks the person's language
 * (`core.person.language`, for a pending guest `pending_guest.language`). Each mail is a list of blocks
 * rendered as plain text and as simple HTML. Mails a stranger can trigger (guest, recovery, extra address)
 * never contain typed text (name, note, address): only admin-written event data and our own wording.
 * Event, shift, task and window names stay as the admin wrote them (German).
 */
import { DEFAULT_LANGUAGE, formatTimeRange, SUPPORTED_LANGUAGES, type Language } from "@tcw/shared";
import type { OutgoingMail } from "../../mail/transport.js";

export type Block = string | { link: string; label: string };

/** One assignment as the mail shows it, already in the mail's language. */
export interface Assignment {
  event: string;
  /** "Samstag, 12. Juni 2027" */
  date: string;
  /** "Bar, 09:00–13:00", or the reported availability in collect mode. */
  what: string;
}

const FOOTER = "TC Waidberg";

/** The mail language from a request or a row: one of the four app languages, anything else German. */
export function mailLanguage(value: unknown): Language {
  return SUPPORTED_LANGUAGES.find((lang) => lang === value) ?? DEFAULT_LANGUAGE;
}

/** Wording of one language. The record below makes the compiler check that every language is complete. */
interface Wording {
  /** Intl locale for the date. fr/it without the Swiss variant: fr-CH and it-CH put a comma after the weekday. */
  locale: string;
  subject: (prefix: string, a: Assignment, label?: string) => string;
  hello: (firstName: string) => string;
  manage: string;
  myShifts: string;
  wholeDay: string;
  /** Collect mode: what the helper reported, and that the plan follows. */
  planFollows: (reported: string) => string;
  task: (name: string) => string;
  signup: { subject: string; subjectWaitlisted: string; registered: string; waitlisted: string; notMeHint: string; notMe: string };
  reminder: { subject: string; one: (date: string) => string; many: (date: string) => string; cantMake: string };
  promoted: { subject: string; text: string; cantMake: string };
  assignment: { subject: string; text: string; cantMake: string };
  change: { subject: string; moved: string; takenBack: string };
  cancelled: { subject: string; text: string; mistake: string };
  verifyDevice: { subject: (label: string) => string; text: (label: string) => string; label: string; ignore: string };
  guestVerify: { subject: string; text: (withDetails: boolean) => string; label: string; ignore: string };
  recovery: { subject: string; text: (withDetails: boolean) => string; question: string; label: string; ignore: string };
  addEmail: { subject: string; text: string; label: string; ignore: string };
}

const end = (withDetails: boolean): string => (withDetails ? ":" : ".");
/** French puts a no-break space before a colon (as the app's fr.json does). */
const FR_COLON = "\u00A0:";

const WORDING: Record<Language, Wording> = {
  de: {
    locale: "de-CH",
    subject: (prefix, a, label) => `${prefix}: ${a.event}, ${a.date}${label ? ` (${label})` : ""}`,
    hello: (name) => `Hallo ${name}`,
    manage: "Anmeldung ansehen oder abmelden",
    myShifts: "Meine Einsätze und Kalender",
    wholeDay: "Ganzer Tag",
    planFollows: (reported) => `${reported}, die Einteilung folgt`,
    task: (name) => `Aufgabe: ${name}`,
    signup: {
      subject: "Angemeldet", subjectWaitlisted: "Reserveliste",
      registered: "Du bist für diesen Einsatz eingetragen:",
      waitlisted: "Der Einsatz ist voll. Du stehst auf der Reserveliste und bekommst eine Mail, sobald ein Platz frei wird:",
      notMeHint: "Hast du dich nicht selbst angemeldet? Mit diesem Link tragen wir dich wieder aus.",
      notMe: "Das war ich nicht",
    },
    reminder: {
      subject: "Erinnerung",
      one: (date) => `Am ${date} hilfst du hier mit:`,
      many: (date) => `Am ${date} hilfst du an mehreren Einsätzen mit:`,
      cantMake: "Kannst du nicht? Dann melde dich bitte ab, damit jemand anderes einspringen kann.",
    },
    promoted: {
      subject: "Nachgerückt",
      text: "Ein Platz ist frei geworden. Du bist von der Reserveliste nachgerückt und jetzt eingetragen:",
      cantMake: "Kannst du nicht mehr? Dann melde dich bitte ab, damit die nächste Person nachrücken kann.",
    },
    assignment: {
      subject: "Deine Einteilung",
      text: "Die Einsatzleitung hat dich eingeteilt:",
      cantMake: "Kannst du doch nicht? Dann melde dich bitte ab, damit die Einsatzleitung umplanen kann.",
    },
    change: {
      subject: "Geänderte Einteilung",
      moved: "Deine Einteilung hat sich geändert. Neu bist du hier eingeteilt:",
      takenBack: "Die Einsatzleitung hat deine Einteilung zurückgenommen. Du bleibst für den Tag gemeldet:",
    },
    cancelled: {
      subject: "Abgemeldet",
      text: "Du bist von diesem Einsatz abgemeldet:",
      mistake: "Falls das ein Versehen war, kannst du dich auf der Helferseite wieder anmelden, solange es Plätze hat.",
    },
    verifyDevice: {
      subject: (label) => `Gerät bestätigen (${label})`,
      text: (label) => `Mit diesem Link merkt sich dein Gerät, dass du ${label} bist. Öffne ihn in dem Browser, in dem du deine Einsätze und den Kalender sehen möchtest. Das Öffnen dieser Mail ändert noch nichts. Der Link gilt 24 Stunden.`,
      label: "Gerät bestätigen",
      ignore: "Hast du das nicht angefordert, kannst du diese Mail ignorieren.",
    },
    guestVerify: {
      subject: "Adresse bestätigen",
      text: (d) => `Bitte bestätige deine Adresse. Danach tragen wir deine Anmeldung ein${end(d)}`,
      label: "Anmeldung prüfen",
      ignore: "Der Link gilt 24 Stunden. Hast du dich nicht angemeldet, kannst du diese Mail ignorieren. Ohne Bestätigung speichern wir nichts.",
    },
    recovery: {
      subject: "Anmeldung als Helfer bestätigen",
      text: (d) => `Jemand hat sich mit deinem Namen für einen Helfereinsatz angemeldet, aber eine Adresse angegeben, die wir nicht kennen. Darum schicken wir den Link an diese Adresse${end(d)}`,
      question: "Warst du das? Mit dem Link wirst du eingetragen. Der Link gilt 24 Stunden.",
      label: "Ja, das war ich",
      ignore: "Warst du es nicht, ignoriere diese Mail. Es wird nichts eingetragen.",
    },
    addEmail: {
      subject: "Zusätzliche Adresse bestätigen",
      text: "Mit diesem Link erkennen wir dich künftig auch unter dieser Adresse. Der Link gilt 24 Stunden.",
      label: "Adresse bestätigen",
      ignore: "Hast du das nicht angefordert, kannst du diese Mail ignorieren.",
    },
  },
  en: {
    locale: "en-GB",
    subject: (prefix, a, label) => `${prefix}: ${a.event}, ${a.date}${label ? ` (${label})` : ""}`,
    hello: (name) => `Hi ${name}`,
    manage: "View or cancel your sign-up",
    myShifts: "My shifts and calendar",
    wholeDay: "Whole day",
    planFollows: (reported) => `${reported}, shift details to follow`,
    task: (name) => `task: ${name}`,
    signup: {
      subject: "Signed up", subjectWaitlisted: "Reserve list",
      registered: "You're signed up for this shift:",
      waitlisted: "This shift is full. You're on the reserve list, and we'll email you as soon as a place becomes free:",
      notMeHint: "Didn't sign up yourself? Use this link and we'll take you off again.",
      notMe: "That wasn't me",
    },
    reminder: {
      subject: "Reminder",
      one: (date) => `On ${date} you're helping out here:`,
      many: (date) => `On ${date} you're helping out on several shifts:`,
      cantMake: "Can't make it? Please cancel so that someone else can step in.",
    },
    promoted: {
      subject: "You're in",
      text: "A place has become free. You've moved up from the reserve list and are now signed up:",
      cantMake: "Can't make it any more? Please cancel so that the next person can move up.",
    },
    assignment: {
      subject: "Your shift",
      text: "The organisers have assigned you:",
      cantMake: "Can't make it after all? Please cancel so that the organisers can plan around it.",
    },
    change: {
      subject: "Shift changed",
      moved: "Your assignment has changed. You're now assigned here:",
      takenBack: "The organisers have withdrawn your assignment. You're still down as available for the day:",
    },
    cancelled: {
      subject: "Cancelled",
      text: "You're no longer signed up for this shift:",
      mistake: "If this was a mistake, you can sign up again on the helper page as long as there are places left.",
    },
    verifyDevice: {
      subject: (label) => `Confirm your device (${label})`,
      text: (label) => `With this link your device will remember that you are ${label}. Open it in the browser where you want to view your shifts and calendar. Opening this email changes nothing yet. The link is valid for 24 hours.`,
      label: "Confirm device",
      ignore: "If you didn't ask for this, you can ignore this email.",
    },
    guestVerify: {
      subject: "Confirm your address",
      text: (d) => `Please confirm your address. We'll then record your sign-up${end(d)}`,
      label: "Review sign-up",
      ignore: "The link is valid for 24 hours. If you didn't sign up, you can ignore this email. Without confirmation we store nothing.",
    },
    recovery: {
      subject: "Confirm your helper sign-up",
      text: (d) => `Someone signed up for a helper shift under your name but gave an address we don't know. That's why we're sending the link to this address${end(d)}`,
      question: "Was that you? The link signs you up. It is valid for 24 hours.",
      label: "Yes, that was me",
      ignore: "If it wasn't you, ignore this email. Nothing will be recorded.",
    },
    addEmail: {
      subject: "Confirm additional address",
      text: "With this link we'll also recognise you by this address in future. The link is valid for 24 hours.",
      label: "Confirm address",
      ignore: "If you didn't ask for this, you can ignore this email.",
    },
  },
  fr: {
    locale: "fr",
    subject: (prefix, a, label) => `${prefix}${FR_COLON} ${a.event}, ${a.date}${label ? ` (${label})` : ""}`,
    hello: (name) => `Bonjour ${name}`,
    manage: "Voir ou annuler mon inscription",
    myShifts: "Mes engagements et calendrier",
    wholeDay: "Toute la journée",
    planFollows: (reported) => `${reported}, la répartition suivra`,
    task: (name) => `tâche${FR_COLON} ${name}`,
    signup: {
      subject: "Inscription confirmée", subjectWaitlisted: "Liste de réserve",
      registered: `Tu es inscrit·e à cet engagement${FR_COLON}`,
      waitlisted: `L’engagement est complet. Tu es sur la liste de réserve et tu recevras un e-mail dès qu’une place se libère${FR_COLON}`,
      notMeHint: "Ce n’est pas toi qui t’es inscrit·e\u00A0? Avec ce lien, nous retirons l’inscription.",
      notMe: "Ce n’était pas moi",
    },
    reminder: {
      subject: "Rappel",
      one: (date) => `Le ${date}, tu donnes un coup de main ici${FR_COLON}`,
      many: (date) => `Le ${date}, tu donnes un coup de main à plusieurs engagements${FR_COLON}`,
      cantMake: "Tu n’es pas disponible\u00A0? Merci de te désinscrire pour que quelqu’un d’autre puisse te remplacer.",
    },
    promoted: {
      subject: "Place libérée",
      text: `Une place s’est libérée. Tu passes de la liste de réserve à la liste des inscrit·e·s${FR_COLON}`,
      cantMake: "Tu n’es plus disponible\u00A0? Merci de te désinscrire pour que la personne suivante puisse prendre la place.",
    },
    assignment: {
      subject: "Ta répartition",
      text: `L’équipe d’organisation t’a attribué cet engagement${FR_COLON}`,
      cantMake: "Finalement, tu n’es pas disponible\u00A0? Merci de te désinscrire pour que l’organisation puisse s’adapter.",
    },
    change: {
      subject: "Répartition modifiée",
      moved: `Ta répartition a changé. Tu es désormais attribué·e ici${FR_COLON}`,
      takenBack: `L’équipe d’organisation a retiré ta répartition. Tu restes annoncé·e pour la journée${FR_COLON}`,
    },
    cancelled: {
      subject: "Désinscription",
      text: `Tu es désinscrit·e de cet engagement${FR_COLON}`,
      mistake: "S’il s’agit d’une erreur, tu peux te réinscrire sur la page des bénévoles tant qu’il reste des places.",
    },
    verifyDevice: {
      subject: (label) => `Confirmer ton appareil (${label})`,
      text: (label) => `Avec ce lien, ton appareil retient que tu es ${label}. Ouvre-le dans le navigateur où tu souhaites consulter tes engagements et ton calendrier. L’ouverture de cet e-mail ne modifie rien. Le lien est valable 24 heures.`,
      label: "Confirmer l’appareil",
      ignore: "Si tu n’as rien demandé, tu peux ignorer cet e-mail.",
    },
    guestVerify: {
      subject: "Confirmer ton adresse",
      text: (d) => `Merci de confirmer ton adresse. Nous enregistrerons ensuite ton inscription${d ? FR_COLON : "."}`,
      label: "Vérifier l’inscription",
      ignore: "Le lien est valable 24 heures. Si tu ne t’es pas inscrit·e, tu peux ignorer cet e-mail. Sans confirmation, nous n’enregistrons rien.",
    },
    recovery: {
      subject: "Confirmer ton inscription comme bénévole",
      text: (d) => `Quelqu’un s’est inscrit à ton nom pour un engagement, mais avec une adresse que nous ne connaissons pas. C’est pourquoi nous envoyons le lien à cette adresse${d ? FR_COLON : "."}`,
      question: "C’était toi\u00A0? Le lien t’inscrit. Il est valable 24 heures.",
      label: "Oui, c’était moi",
      ignore: "Si ce n’était pas toi, ignore cet e-mail. Rien ne sera enregistré.",
    },
    addEmail: {
      subject: "Confirmer une adresse supplémentaire",
      text: "Avec ce lien, nous te reconnaîtrons aussi à cette adresse. Le lien est valable 24 heures.",
      label: "Confirmer l’adresse",
      ignore: "Si tu n’as rien demandé, tu peux ignorer cet e-mail.",
    },
  },
  it: {
    locale: "it",
    subject: (prefix, a, label) => `${prefix}: ${a.event}, ${a.date}${label ? ` (${label})` : ""}`,
    hello: (name) => `Ciao ${name}`,
    manage: "Vedi o annulla l’iscrizione",
    myShifts: "I miei turni e calendario",
    wholeDay: "Tutto il giorno",
    planFollows: (reported) => `${reported}, i turni seguiranno`,
    task: (name) => `compito: ${name}`,
    signup: {
      subject: "Iscrizione confermata", subjectWaitlisted: "Lista di riserva",
      registered: "Sei iscritto/a a questo turno:",
      waitlisted: "Il turno è al completo. Sei in lista di riserva e riceverai un’e-mail appena si libera un posto:",
      notMeHint: "Non ti sei iscritto/a tu? Con questo link annulliamo l’iscrizione.",
      notMe: "Non ero io",
    },
    reminder: {
      subject: "Promemoria",
      one: (date) => `${capitalize(date)} dai una mano qui:`,
      many: (date) => `${capitalize(date)} dai una mano in più turni:`,
      cantMake: "Non puoi? Annulla l’iscrizione, così qualcun altro può prendere il tuo posto.",
    },
    promoted: {
      subject: "Posto libero per te",
      text: "Si è liberato un posto. Sei passato/a dalla lista di riserva e ora sei iscritto/a:",
      cantMake: "Non puoi più? Annulla l’iscrizione, così la prossima persona può subentrare.",
    },
    assignment: {
      subject: "Il tuo turno",
      text: "L’organizzazione ti ha assegnato:",
      cantMake: "Alla fine non puoi? Annulla l’iscrizione, così l’organizzazione può riorganizzarsi.",
    },
    change: {
      subject: "Turno modificato",
      moved: "Il tuo turno è cambiato. Ora sei assegnato/a qui:",
      takenBack: "L’organizzazione ha ritirato la tua assegnazione. Resti segnalato/a per la giornata:",
    },
    cancelled: {
      subject: "Iscrizione annullata",
      text: "La tua iscrizione a questo turno è annullata:",
      mistake: "Se è stato un errore, puoi iscriverti di nuovo sulla pagina dei volontari finché ci sono posti.",
    },
    verifyDevice: {
      subject: (label) => `Conferma il dispositivo (${label})`,
      text: (label) => `Con questo link il tuo dispositivo ricorda che sei ${label}. Aprilo nel browser in cui vuoi vedere i tuoi turni e il calendario. Aprire questa e-mail non modifica nulla. Il link è valido 24 ore.`,
      label: "Conferma dispositivo",
      ignore: "Se non l’hai richiesto, puoi ignorare questa e-mail.",
    },
    guestVerify: {
      subject: "Conferma il tuo indirizzo",
      text: (d) => `Conferma il tuo indirizzo. Poi registriamo la tua iscrizione${end(d)}`,
      label: "Verifica l’iscrizione",
      ignore: "Il link è valido 24 ore. Se non ti sei iscritto/a, puoi ignorare questa e-mail. Senza conferma non salviamo nulla.",
    },
    recovery: {
      subject: "Conferma la tua iscrizione come volontario/a",
      text: (d) => `Qualcuno si è iscritto a un turno con il tuo nome, ma ha indicato un indirizzo che non conosciamo. Per questo mandiamo il link a questo indirizzo${end(d)}`,
      question: "Eri tu? Con il link vieni iscritto/a. Il link è valido 24 ore.",
      label: "Sì, ero io",
      ignore: "Se non eri tu, ignora questa e-mail. Non verrà registrato nulla.",
    },
    addEmail: {
      subject: "Conferma l’indirizzo aggiuntivo",
      text: "Con questo link ti riconosceremo anche con questo indirizzo. Il link è valido 24 ore.",
      label: "Conferma indirizzo",
      ignore: "Se non l’hai richiesto, puoi ignorare questa e-mail.",
    },
  },
};

/** Italian writes "Sabato 12 giugno" at the start of a sentence (no preposition before a weekday date). */
function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const DATE_FORMATS = Object.fromEntries((Object.keys(WORDING) as Language[]).map((lang) => [
  lang, new Intl.DateTimeFormat(WORDING[lang].locale, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }),
])) as Record<Language, Intl.DateTimeFormat>;

/** "2027-06-12" as each language writes it: "Samstag, 12. Juni 2027", "Saturday, 12 June 2027", "samedi 12 juin 2027", "sabato 12 giugno 2027". */
export function dateText(lang: Language, day: string): string {
  const text = DATE_FORMATS[lang].format(new Date(`${day}T00:00:00Z`));
  const first = FIRST_OF_MONTH[lang];
  return first ? text.replace(/^(\S+) 1 /, `$1 ${first} `) : text;
}

/** French and Italian write the first of the month as an ordinal: "samedi 1er mai", "sabato 1º maggio". */
const FIRST_OF_MONTH: Partial<Record<Language, string>> = { fr: "1er", it: "1º" };

/** A fixed shift: "Bar, 09:00–13:00" (de), "Bar, 9:00 AM–1:00 PM" (en), plus the task if one is set. */
export function shiftText(lang: Language, shift: { label: string; starts: string; ends: string }, task?: string): string {
  const text = `${shift.label}, ${formatTimeRange(shift.starts.slice(0, 5), shift.ends.slice(0, 5), lang)}`;
  return task ? `${text}, ${WORDING[lang].task(task)}` : text;
}

/** Collect mode: the reported windows (or the whole day), and that the plan follows. */
export function reportedText(lang: Language, windows: { label: string; starts: string; ends: string }[]): string {
  const reported = windows.length === 0
    ? WORDING[lang].wholeDay
    : windows.map((w) => `${w.label} ${formatTimeRange(w.starts.slice(0, 5), w.ends.slice(0, 5), lang)}`).join(", ");
  return WORDING[lang].planFollows(reported);
}

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export function render(lang: Language, to: string, subject: string, blocks: Block[]): OutgoingMail {
  const all: Block[] = [...blocks, FOOTER];
  const colon = lang === "fr" ? FR_COLON : ":";
  const text = all.map((b) => (typeof b === "string" ? b : `${b.label}${colon}\n${b.link}`)).join("\n\n");
  const html = all.map((b) => (typeof b === "string"
    ? `<p>${escapeHtml(b).replaceAll("\n", "<br>")}</p>`
    : `<p><a href="${escapeHtml(b.link)}">${escapeHtml(b.label)}</a></p>`)).join("\n");
  return { to, subject, text, html: `<!doctype html><html lang="${lang}"><body>${html}</body></html>` };
}

const details = (a: Assignment): string => `${a.event}\n${a.date}\n${a.what}`;

export function signupConfirmation(
  lang: Language, to: string, firstName: string, a: Assignment, waitlisted: boolean, manage: string, notMe: string, opts?: { label?: string; myUrl?: string },
): OutgoingMail {
  const w = WORDING[lang];
  return render(lang, to, w.subject(waitlisted ? w.signup.subjectWaitlisted : w.signup.subject, a, opts?.label), [
    w.hello(firstName),
    waitlisted ? w.signup.waitlisted : w.signup.registered,
    details(a),
    { link: manage, label: w.manage },
    ...(opts?.myUrl ? [{ link: opts.myUrl, label: w.myShifts }] : []),
    w.signup.notMeHint,
    { link: notMe, label: w.signup.notMe },
  ]);
}

/** Two days before: all of the person's shifts that day, each with its manage link. */
export function reminder(lang: Language, to: string, firstName: string, items: { assignment: Assignment; manage: string }[]): OutgoingMail {
  const w = WORDING[lang];
  const first = items[0]!.assignment;
  return render(lang, to, w.subject(w.reminder.subject, first), [
    w.hello(firstName),
    items.length === 1 ? w.reminder.one(first.date) : w.reminder.many(first.date),
    ...items.flatMap((item) => [details(item.assignment), { link: item.manage, label: w.manage }]),
    w.reminder.cantMake,
  ]);
}

export function promoted(lang: Language, to: string, firstName: string, a: Assignment, manage: string, myUrl?: string): OutgoingMail {
  const w = WORDING[lang];
  return render(lang, to, w.subject(w.promoted.subject, a), [
    w.hello(firstName), w.promoted.text, details(a), w.promoted.cantMake, { link: manage, label: w.manage },
    ...(myUrl ? [{ link: myUrl, label: w.myShifts }] : []),
  ]);
}

export function assignment(lang: Language, to: string, firstName: string, a: Assignment, manage: string, myUrl?: string): OutgoingMail {
  const w = WORDING[lang];
  return render(lang, to, w.subject(w.assignment.subject, a), [
    w.hello(firstName), w.assignment.text, details(a), w.assignment.cantMake, { link: manage, label: w.manage },
    ...(myUrl ? [{ link: myUrl, label: w.myShifts }] : []),
  ]);
}

/** A published assignment moved (or was taken back: the helper stays registered for the day). */
export function assignmentChange(lang: Language, to: string, firstName: string, a: Assignment, assigned: boolean, manage: string, myUrl?: string): OutgoingMail {
  const w = WORDING[lang];
  return render(lang, to, w.subject(w.change.subject, a), [
    w.hello(firstName), assigned ? w.change.moved : w.change.takenBack, details(a), { link: manage, label: w.manage },
    ...(myUrl ? [{ link: myUrl, label: w.myShifts }] : []),
  ]);
}

export function cancelled(lang: Language, to: string, firstName: string, a: Assignment): OutgoingMail {
  const w = WORDING[lang];
  return render(lang, to, w.subject(w.cancelled.subject, a), [w.hello(firstName), w.cancelled.text, details(a), w.cancelled.mistake]);
}

export function verifyDevice(lang: Language, to: string, label: string, link: string): OutgoingMail {
  const w = WORDING[lang];
  return render(lang, to, w.verifyDevice.subject(label), [w.hello(label), w.verifyDevice.text(label), { link, label: w.verifyDevice.label }, w.verifyDevice.ignore]);
}

export function guestVerify(lang: Language, to: string, a: Assignment | null, link: string): OutgoingMail {
  const w = WORDING[lang].guestVerify;
  return render(lang, to, w.subject, [w.text(a !== null), ...(a ? [details(a)] : []), { link, label: w.label }, w.ignore]);
}

export function recovery(lang: Language, to: string, a: Assignment | null, link: string): OutgoingMail {
  const w = WORDING[lang].recovery;
  return render(lang, to, w.subject, [w.text(a !== null), ...(a ? [details(a)] : []), w.question, { link, label: w.label }, w.ignore]);
}

export function addEmail(lang: Language, to: string, link: string): OutgoingMail {
  const w = WORDING[lang].addEmail;
  return render(lang, to, w.subject, [w.text, { link, label: w.label }, w.ignore]);
}

/** Admin login link (packages/auth mints it; sent directly, not through the outbox). The admin is German only. */
export function adminMagicLink(to: string, link: string): OutgoingMail {
  return render("de", to, "Anmeldung TCW-Admin", [
    "Mit diesem Link meldest du dich im TCW-Admin an. Er gilt 15 Minuten und nur einmal.",
    { link, label: "Im TCW-Admin anmelden" },
    "Hast du keine Anmeldung angefordert, kannst du diese Mail ignorieren.",
  ]);
}
