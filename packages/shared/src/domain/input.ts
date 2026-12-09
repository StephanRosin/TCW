/**
 * Pruefungen fuer Eingaben an der Servergrenze. Was hier durchfaellt, ist eine ungueltige Anfrage (400),
 * kein Serverfehler: PostgreSQL lehnt NUL in text ab, Fastify liefert wiederholte Query-Parameter als Liste.
 */

/** Groesster Wert einer PostgreSQL-integer-Spalte (int4). */
export const MAX_INT4 = 2_147_483_647;

/** Ein Query-Parameter als Text: fehlt er, ""; null bei einer Liste (?a=1&a=2) oder NUL. */
export function queryText(value: unknown): string | null {
  if (value === undefined) return "";
  return typeof value === "string" && !value.includes("\0") ? value : null;
}

/** Nicht leerer Text mit hoechstens `maxLength` Zeichen und ohne NUL. */
export function isBoundedText(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value !== "" && value.length <= maxLength && !value.includes("\0");
}
