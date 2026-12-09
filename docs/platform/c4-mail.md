# C4: mail outbox, worker and reminder

Code: `packages/core/src/services/helfer/outbox.ts` (queue), `mail-worker.ts` (send), `mail-texts.ts`
(German texts), `packages/core/src/mail/transport.ts` (Brevo, Mailpit, capture). Migration 0010
(`helfer.mail_outbox`), rollback `ops/postgres/rollback/0010_helfer_mail_outbox.down.sql`.

## How a mail goes out

1. A domain function queues the mail **in the transaction of its change** (`enqueueMail`): sign-up,
   member cancellation, promotion from the reserve list, device verification, guest link, recovery,
   extra address. The row holds ids and, for link mails, the address. No token, no text.
2. The admin process runs the worker every 30 s (only when a transport is configured). Per row a short
   transaction claims it (`FOR UPDATE SKIP LOCKED`), checks it is still worth sending, **mints the links**
   and renders the mail. The send runs after that transaction with a 10 s timeout.
3. Success: `sent_at`. Failure: status code in `last_status`, next try after 1, 5, 30, 120 minutes;
   after 5 attempts the row is dropped. A retry mints new links; the earlier ones stay valid until they
   expire, so a person may hold two working links (accepted).
   A failure while preparing (before the send) counts as an attempt too, so a broken row never holds
   the head of the queue. One worker runs (the admin process); a second worker with a clock more than a
   minute ahead could send a row twice (accepted, not prevented).

A row is **dropped, not sent**, when its deadline (`send_by`) passed, the registration's status no
longer fits (confirmation: registered or reserve; promotion: registered; cancellation: cancelled), the
person is inactive or gone, the pending guest sign-up is done or expired, or no address is left.
Deadlines: link mails 1 h, promotion 1 day, confirmation and cancellation 3 days. So switching mail on
later never sends an old backlog. The daily job drops what expired (also with mail off) and deletes sent
and dropped rows after 30 days.

## Recipient of registration mails

The address typed at sign-up if the person holds it; otherwise the person's confirmed address;
otherwise any address of the person (alphabetical). A verified device that signs up with someone
else's address therefore never mails that address.

## Texts

German, du-form, plain text plus simple HTML (admin text is escaped). Mails a stranger can trigger
(guest link, recovery, extra address) contain no typed text: no name, note or address from the form,
only our wording and the admin's event data. Kinds: sign-up confirmation (or reserve list) with
management link and "Das war ich nicht", promotion with management link, cancellation, device
verification, guest verification, recovery, extra address, admin login link.

## Links (contract with C5)

`<HELFER_ORIGIN>/link/<purpose>#<token>` (token in the fragment: never in server or proxy logs) with purpose `manage`, `not_me`, `verify_device`,
`guest_verify`, `recovery`, `add_email`. The page shows what the link is for (`inspectToken`, read-only)
and changes state only on POST.

## Configuration (admin process)

| Variable | Meaning |
|---|---|
| `MAIL_MODE` | `off` (default), `mailpit`, `brevo`, `mailjet` |
| `MAIL_FROM`, `MAIL_FROM_NAME` | sender; required unless off (name default "TC Waidberg") |
| `HELFER_ORIGIN` | origin of the Helfer app for links; required unless off |
| `BREVO_API_KEY` | only from the env of the service, never in the repo |
| `MAILJET_API_KEY`, `MAILJET_SECRET_KEY` | the same |
| `MAILPIT_URL` | default `http://127.0.0.1:8025` |

The process refuses to start when a sending mode lacks sender or origin. Logs name the row id, kind and
status code only, never an address or content.

The admin login link (`packages/auth`) goes **directly** through the same transport, not the outbox:
auth mints its own 15-minute token. Without a transport the route answers 503 as before.

## Dev

Mailpit as catcher, for example `podman run -d --rm -p 127.0.0.1:8025:8025 docker.io/axllent/mailpit`
and `MAIL_MODE=mailpit`. Sending uses Mailpit's HTTP API (`POST /api/v1/send`, checked with 1.34.1).

## Provider

- Live: Mailjet (`MAIL_MODE=mailjet`), text and HTML, with click and open tracking off per message, so
  the token links reach the Helfer app unchanged.
- Brevo cannot switch tracking off per message or in a free account (checked 09.12.2026): its HTML links
  run through Brevo's click counter. The Brevo transport therefore sends the text part only.
- Sender domain `sterostxc.ch`: verification and DKIM records from the provider account, SPF include,
  DMARC `p=none`. Values are in the provider accounts, not here.

## Reminder (C4b, migration 0011)

`reminders.ts`: the admin process queues hourly. From 08:00 Zurich time it adds one reminder per person
for the day after tomorrow (Zurich calendar, so DST does not shift it; tested across both switches).
Only registered places of visible events count; reserve and cancelled entries do not. A unique index on
(person, day) makes reruns harmless. The deadline is midnight before the day. The worker lists all of
that person's registered shifts that day in time order, each with its management link; a place
cancelled after queueing is left out, and with none left the reminder is dropped.

## Not in C4

"Deine Einteilung" and change notice, "Einsatz bestätigt", and admin-triggered promotion and
cancellation mails come in C7, where their triggers are.
