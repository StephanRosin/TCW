/**
 * Fehlertypen der Admin-Dienste. `ValidationError` führt im HTTP-Layer zu 400,
 * `ConflictError` zu 409 (z. B. Eindeutigkeitsverletzung).
 */
export class ValidationError extends Error {
  override readonly name = "ValidationError";
}

export class ConflictError extends Error {
  override readonly name = "ConflictError";
}

/** Shift or day is full: the only conflict an admin may override ("Trotzdem eintragen", `full` in the answer). */
export class CapacityError extends ConflictError {}

/** PostgreSQL-Fehlerklasse 23: Integritaetsverletzung (unique, foreign key, check, not null). */
const INTEGRITY_VIOLATION_CLASS = "23";

/** Ob ein Fehler eine Constraint-Verletzung von PostgreSQL ist (SQLSTATE 23xxx). */
function isConstraintViolation(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && code.length === 5 && code.startsWith(INTEGRITY_VIOLATION_CLASS);
}

/**
 * Führt eine schreibende DB-Operation aus. Constraint-Verletzungen werden serverseitig
 * geloggt und als generischer `ConflictError` weitergegeben, damit keine internen
 * Constraint-/Spaltennamen an Clients gelangen. Alles andere (Timeout, Verbindungsabbruch,
 * eigene Validierungsfehler) geht unverändert weiter: ein Ausfall ist kein Datenkonflikt.
 */
export async function runDatabaseWrite<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (!isConstraintViolation(error)) throw error;
    console.error("Datenbank-Schreibfehler:", error);
    throw new ConflictError("Speichern nicht möglich – Datenkonflikt in der Datenbank.");
  }
}
