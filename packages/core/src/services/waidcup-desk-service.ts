/**
 * Empfang der Waidcup-Adminseite: führt das (turnierweite) Bezahlt-Tracking und
 * den (tagesbezogenen) Check-In zu einer Personenliste zusammen, damit sich beides
 * an einem Tisch in einer Zeile erledigen lässt. Keine eigene Auswertungslogik –
 * reine Zusammenführung von getWaidcupPayments (Kosten/Status/Totals) und der
 * heutigen Check-In-Liste (Anwesenheit + heutige Startzeit). Personen sind über
 * denselben waidcupPersonKey verknüpft; wer heute spielt, steht wegen der
 * Match-Ableitung stets auch im Bezahlt-Tracking.
 */
import type { WaidcupDeskPerson, WaidcupDeskResponse } from "@tcw/shared";
import type { TcwDb } from "../db/kysely.js";
import { personsPlayingOn, readPresentPersonKeys } from "./waidcup-checkin-service.js";
import { getWaidcupPayments } from "./waidcup-payments-service.js";

export async function getWaidcupDesk(
  database: TcwDb,
  tournamentId: number,
  day: string,
): Promise<WaidcupDeskResponse> {
  const payments = await getWaidcupPayments(database, tournamentId);
  const todayByKey = await personsPlayingOn(database, tournamentId, day);
  // Auch eine Zahlung vor dem ersten Spieltag kann bereits einen Check-in gesetzt haben.
  const present = await readPresentPersonKeys(database, tournamentId, day);

  const persons: WaidcupDeskPerson[] = payments.persons.map((person) => {
    const today = todayByKey.get(person.personKey);
    return {
      personKey: person.personKey,
      name: person.name,
      disciplines: person.disciplines,
      cost: person.cost,
      status: person.status,
      firstMatchDate: person.firstMatchDate,
      firstMatchTime: person.firstMatchTime,
      playsToday: today !== undefined,
      todayMatchTime: today?.time ?? "",
      todayMatchCourt: today?.court ?? "",
      present: present.has(person.personKey),
    };
  });

  return {
    day,
    persons,
    totalOpen: payments.totalOpen,
    totalPaid: payments.totalPaid,
    totalCancelled: payments.totalCancelled,
  };
}
