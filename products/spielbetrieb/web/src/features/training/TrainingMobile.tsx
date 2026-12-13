import { useState, type JSX } from "react";
import { formatClock, formatTimeRange, PUBLIC_TRAINING_COURTS, type TrainingRow } from "@tcw/shared";
import { useI18n } from "../../i18n/I18nProvider.js";
import { shortName, trainingGrid } from "./trainingModel.js";
import "./training.css";

export function TrainingMobile({ day, rows }: Readonly<{ day: string; rows: TrainingRow[] }>): JSX.Element {
  const { language, t, translateKnown } = useI18n();
  const [selected, setSelected] = useState("");
  return (
    <div className="training-mobile">
      <table aria-label={day} lang={language}>
        <thead>
          <tr>
            <th scope="col">{t("training.time")}</th>
            {PUBLIC_TRAINING_COURTS.map((number) => <th key={number} scope="col">{t("training.court", { number })}</th>)}
          </tr>
        </thead>
        <tbody>
          {trainingGrid(rows).map(({ from, to, cells }) => (
            <tr key={from} className={from.endsWith(":00") ? "hour-start" : undefined}>
              <th scope="row">
                {formatClock(from, language)}
                {to && <span>– {formatClock(to, language)}</span>}
              </th>
              {cells.map(({ first, count, name, rowSpan, end }) => {
                const number = count === 1 ? String(first) : `${first}–${first + count - 1}`;
                const label = name === "12h" ? t("training.legend.twelveHours.text") : translateKnown(name ?? "");
                const detail = `${formatTimeRange(from, end, language)} · ${t("training.court", { number })} · ${label}`;
                return (
                  <td key={first} colSpan={count} rowSpan={rowSpan}>
                    {name ? (
                      <button type="button" aria-label={detail} aria-pressed={selected === detail}
                        className={name === "12h" ? "is-reservable" : undefined}
                        onClick={() => setSelected(selected === detail ? "" : detail)}>
                        {shortName(name, language, t)}
                      </button>
                    ) : t("common.none")}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <output>{selected || t("training.key")}</output>
    </div>
  );
}
