/**
 * Reine Zustandslogik des Empfangs (DeskPanel): Zahlungsstatus und Anwesenheit lokal
 * nachführen, ohne die Liste neu zu laden, und eine Änderung rückgängig machen.
 */
import type { WaidcupDeskPerson, WaidcupDeskResponse, WaidcupPaymentStatus } from "@tcw/shared";

/** Person mit neuem Zahlungsstatus; „bezahlt" checkt eine heute spielende Person serverseitig auch ein. */
export function withStatus(person: WaidcupDeskPerson, next: WaidcupPaymentStatus): WaidcupDeskPerson {
  const autoPresent = next === "paid" && person.playsToday;
  return { ...person, status: next, present: autoPresent ? true : person.present };
}

/** Neuen Zustand mit geändertem Zahlungsstatus einer Person (inkl. CHF-Totals). */
export function applyStatus(
  prev: WaidcupDeskResponse,
  person: WaidcupDeskPerson,
  next: WaidcupPaymentStatus,
): WaidcupDeskResponse {
  const persons = prev.persons.map((p) => (p.personKey === person.personKey ? withStatus(p, next) : p));
  const delta: Record<WaidcupPaymentStatus, number> = { open: 0, paid: 0, cancelled: 0 };
  delta[person.status] -= person.cost;
  delta[next] += person.cost;
  return {
    ...prev,
    persons,
    totalOpen: prev.totalOpen + delta.open,
    totalPaid: prev.totalPaid + delta.paid,
    totalCancelled: prev.totalCancelled + delta.cancelled,
  };
}

/** Neuen Zustand mit geänderter Anwesenheit einer Person. */
export function applyPresent(prev: WaidcupDeskResponse, personKey: string, present: boolean): WaidcupDeskResponse {
  const persons = prev.persons.map((p) => (p.personKey === personKey ? { ...p, present } : p));
  return { ...prev, persons };
}

/** Setzt Zahlungsstatus und Anwesenheit einer Person auf den Stand `before` zurück (Rückgängig). */
export function restorePerson(prev: WaidcupDeskResponse, before: WaidcupDeskPerson): WaidcupDeskResponse {
  const current = prev.persons.find((p) => p.personKey === before.personKey);
  if (!current) return prev;
  return applyPresent(applyStatus(prev, current, before.status), before.personKey, before.present);
}
