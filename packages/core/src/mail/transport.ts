/**
 * Mail transports behind one interface (C4a): Brevo (transactional API), Mailpit (dev catcher, HTTP send
 * API) and a capture transport for tests. Errors carry only a status code, never the provider's answer
 * or the mail content (no personal data in logs).
 */
import type { MailConfig } from "../config.js";

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface MailTransport {
  send(mail: OutgoingMail): Promise<void>;
}

export class MailSendError extends Error {
  constructor(readonly status: string) {
    super(`Mailversand fehlgeschlagen (${status})`);
    this.name = "MailSendError";
  }
}

const TIMEOUT_MS = 10_000;

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<void> {
  let response: Response;
  try {
    response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new MailSendError("network");
  }
  await response.body?.cancel();
  if (!response.ok) throw new MailSendError(String(response.status));
}

/**
 * Brevo transactional API, text only: Brevo rewrites the links of the HTML part through its click
 * tracker (token links via a third party, and GMX files it as spam) and the free account has no switch
 * to turn that off (checked 09.12.2026). The text part is sent unchanged.
 */
export function brevoTransport(config: Pick<MailConfig, "brevoApiKey" | "from" | "fromName">): MailTransport {
  return {
    send: (mail) => post("https://api.brevo.com/v3/smtp/email", { "api-key": config.brevoApiKey, accept: "application/json" }, {
      sender: { email: config.from, name: config.fromName }, to: [{ email: mail.to }],
      subject: mail.subject, textContent: mail.text,
    }),
  };
}

/** Brevo deletes an API key after 90 days without use: a daily call keeps it alive. False = key rejected.
 * The key may only send transactional mail, so not /account (403) but the transactional statistics. */
export async function brevoKeyAlive(apiKey: string): Promise<boolean> {
  try {
    const response = await fetch("https://api.brevo.com/v3/smtp/statistics/aggregatedReport?days=1", { headers: { "api-key": apiKey, accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Mailjet Send API v3.1 with text and HTML: click and open tracking are off per message, so the links
 * with tokens go straight to the Helfer app (Brevo cannot do that, see above).
 */
export function mailjetTransport(config: Pick<MailConfig, "mailjetApiKey" | "mailjetSecretKey" | "from" | "fromName">): MailTransport {
  const auth = `Basic ${Buffer.from(`${config.mailjetApiKey}:${config.mailjetSecretKey}`).toString("base64")}`;
  return {
    send: (mail) => post("https://api.mailjet.com/v3.1/send", { Authorization: auth }, {
      Messages: [{
        From: { Email: config.from, Name: config.fromName }, To: [{ Email: mail.to }],
        Subject: mail.subject, TextPart: mail.text, HTMLPart: mail.html,
        TrackClicks: "disabled", TrackOpens: "disabled",
      }],
    }),
  };
}

/** Mailpit (dev): POST /api/v1/send. */
export function mailpitTransport(config: Pick<MailConfig, "mailpitUrl" | "from" | "fromName">): MailTransport {
  return {
    send: (mail) => post(`${config.mailpitUrl}/api/v1/send`, {}, {
      From: { Email: config.from, Name: config.fromName }, To: [{ Email: mail.to }], Subject: mail.subject, Text: mail.text, HTML: mail.html,
    }),
  };
}

/** Tests: keeps the mails in memory; `fail` makes the next sends throw. */
export function captureTransport(): MailTransport & { sent: OutgoingMail[]; fail: string | null } {
  const transport = {
    sent: [] as OutgoingMail[],
    fail: null as string | null,
    send(mail: OutgoingMail): Promise<void> {
      if (transport.fail) return Promise.reject(new MailSendError(transport.fail));
      transport.sent.push(mail);
      return Promise.resolve();
    },
  };
  return transport;
}

/** The transport for the configured mode; null when mail is off. */
export function transportFor(config: MailConfig): MailTransport | null {
  if (config.mode === "brevo") return brevoTransport(config);
  if (config.mode === "mailjet") return mailjetTransport(config);
  if (config.mode === "mailpit") return mailpitTransport(config);
  return null;
}
