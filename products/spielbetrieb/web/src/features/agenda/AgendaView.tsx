/**
 * Agenda: laufende und bevorstehende Vereins-Veranstaltungen, nach Datum
 * sortiert. Der Anlass verlinkt auf die TCW-Detailseite (neuer Tab); der Ort
 * entfällt (immer derselbe). Letzte Spalte: Anmeldeinfo.
 */
import type { JSX } from "react";
import { publicApi } from "../../api/client.js";
import { useResource } from "../../api/useResource.js";
import { ResourceView } from "../../components/ResourceView.js";
import { useI18n } from "../../i18n/I18nProvider.js";
import "./agenda.css";

export function AgendaView(): JSX.Element {
  const { t } = useI18n();
  const state = useResource(() => publicApi.agenda(), []);

  return (
    <section>
      <ResourceView state={state} errorKey="agenda.loadError">
        {(data) =>
          data.events.length === 0 ? (
            <div className="state">{t("agenda.empty")}</div>
          ) : (
            <div className="table-wrap">
              <table className="board board--stack">
                <thead>
                  <tr>
                    <th className="agenda-col-date">{t("agenda.date")}</th>
                    <th>{t("agenda.event")}</th>
                    <th>{t(data.events.some((event) => event.provisional) ? "agenda.info" : "agenda.registration")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.events.map((event, index) => (
                    <tr key={`${event.detailUrl}-${index}`}>
                      <td className="agenda-col-date stack-meta">{event.dateLabel}</td>
                      <td>
                        {event.detailUrl ? (
                          <a href={event.detailUrl} target="_blank" rel="noopener noreferrer">
                            {event.title}
                          </a>
                        ) : (
                          event.title
                        )}
                        {event.provisional && <span className="agenda-category">{t("agenda.provisional")}</span>}
                        {event.category ? <span className="agenda-category">{event.category}</span> : null}
                        {event.supplement && <div className="agenda-info">{event.supplement}</div>}
                      </td>
                      <td className={event.provisional ? "agenda-info" : "agenda-registration"}>{event.registrationLabel}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
      </ResourceView>
    </section>
  );
}
