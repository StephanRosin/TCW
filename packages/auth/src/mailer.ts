/** Sends the magic-link mail. The real implementation (Brevo) comes with phase C4. */
export interface Mailer {
  sendMagicLink(to: string, link: string): Promise<void>;
}
