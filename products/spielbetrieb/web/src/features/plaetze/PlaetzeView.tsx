/**
 * Plätze: links das Webcam-Bild (Klick öffnet es im Vollbild – dasselbe Modal
 * wie die Teamfotos), rechts die Live-Platzbelegung aus GotCourts, selbst
 * gerendert. Das Webcam-Standbild wird alle 10 Sekunden frisch geladen.
 *
 * Ein optionaler `?at=`-Parameter (ISO, z. B. 2026-07-01T19:30) verschiebt den
 * Bezugszeitpunkt der Belegung – zum Testen; ohne ihn gilt „jetzt".
 */
import { useEffect, useState, type JSX } from "react";
import { formatTimeSpan, type CourtBlock } from "@tcw/shared";
import { ResourceView } from "../../components/ResourceView.js";
import { CM_RESERVATION_URL, GOTCOURTS_URL } from "../../components/SiteHeader.js";
import { useI18n } from "../../i18n/I18nProvider.js";
import { TeamPhotoModal } from "../teams/TeamPhotoModal.js";
import { clockTime, useCourts } from "./useCourts.js";

// Same-Origin-Proxy (siehe products/spielbetrieb/server/src/routes/webcam.ts): umgeht
// CSP/Mixed-Content und verbirgt den internen Kamera-Host.
const WEBCAM_URL = "/api/webcam";
const REFRESH_MS = 10_000;

/** Hängt einen Zeitstempel an, damit der Browser ein frisches Standbild lädt. */
export function webcamSrc(tick: number): string {
  return `${WEBCAM_URL}?t=${tick}`;
}

/** Optionaler Test-Zeitpunkt aus der URL (?at=YYYY-MM-DDTHH:MM). */
function testAt(): string | undefined {
  if (typeof window === "undefined") return undefined;
  return new URLSearchParams(window.location.search).get("at") ?? undefined;
}

function OccupancyBlock({ block }: Readonly<{ block: CourtBlock }>): JSX.Element {
  const { t, language } = useI18n();
  return (
    <div className={block.live ? "courts-block courts-block--live" : "courts-block"}>
      <div className="courts-block__head">
        <span className="courts-block__label">
          {block.live ? <><span aria-hidden="true">🎾</span> {t("plaetze.now")}</> : t("plaetze.next")}
        </span>
        <span className="courts-block__time">{formatTimeSpan(block.label, language)}</span>
      </div>
      {block.bookings.length === 0 ? (
        <div className="courts-empty">{t("plaetze.noPlay")}</div>
      ) : (
        <ul className="courts-list">
          {block.bookings.map((booking) => (
            <li className="courts-row" key={`${booking.court}-${booking.from}`}>
              <span className="courts-row__court">{booking.court}</span>
              <span className="courts-row__who">{booking.who}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function PlaetzeView(): JSX.Element {
  const { t, locale } = useI18n();
  const [tick, setTick] = useState(() => Date.now());
  const [failed, setFailed] = useState(false);
  const [modalSrc, setModalSrc] = useState<string | null>(null);
  const { state: occupancy, staleSince } = useCourts(testAt());
  const openWebcam = (): void => setModalSrc(webcamSrc(Date.now()));

  useEffect(() => {
    // Jeder Takt versucht es neu, damit ein einzelner Fehlschlag die Webcam nicht dauerhaft ausblendet.
    const id = setInterval(() => {
      setTick(Date.now());
      setFailed(false);
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, []);

  return (
    <section className="plaetze">
      <div className="plaetze__grid">
        <figure className="plaetze__cam">
          <figcaption className="plaetze__caption">
            {t("plaetze.webcam")}
            {failed ? null : (
              <button type="button" className="tcw-btn plaetze__cam-open" onClick={openWebcam}>
                {t("plaetze.webcamOpen")}
              </button>
            )}
          </figcaption>
          {failed ? (
            <div className="plaetze__cam-error state">{t("plaetze.webcamError")}</div>
          ) : (
            // Klick aufs Bild als Abkürzung für die Maus; für die Tastatur ist der Knopf im Kartenkopf da.
            <button type="button" className="plaetze__cam-btn" onClick={openWebcam} tabIndex={-1}>
              <img
                className="plaetze__cam-img"
                src={webcamSrc(tick)}
                alt={t("plaetze.webcam")}
                onError={() => setFailed(true)}
              />
            </button>
          )}
        </figure>

        <div className="plaetze__occupancy">
          <div className="plaetze__caption">
            {t("plaetze.occupancy")}
            <a className="tcw-btn plaetze__cam-open" href={GOTCOURTS_URL} target="_blank" rel="noopener noreferrer">
              {t("plaetze.book")} <span className="tcw-btn__icon" aria-hidden="true">↗</span>
            </a>
          </div>
          <div className="plaetze__courts">
            {staleSince && <p className="plaetze__stale">{t("plaetze.staleSince", { time: clockTime(staleSince, locale) })}</p>}
            <ResourceView state={occupancy} errorKey="plaetze.occupancyError">
              {(data) =>
                !data.available ? (
                  <div className="state plaetze__unavailable">
                    <p>{t("plaetze.occupancyUnavailable")}</p>
                    <p>{t("plaetze.occupancyHint")}</p>
                    <a className="tcw-btn" href={CM_RESERVATION_URL} target="_blank" rel="noopener noreferrer">
                      {t("nav.cmReservation")} <span className="tcw-btn__icon" aria-hidden="true">↗</span>
                    </a>
                  </div>
                ) : (
                  <>
                    {data.blocks.map((block) => (
                      <OccupancyBlock block={block} key={block.label} />
                    ))}
                  </>
                )
              }
            </ResourceView>
          </div>
        </div>
      </div>

      {modalSrc ? (
        <TeamPhotoModal src={modalSrc} title={t("plaetze.webcam")} onClose={() => setModalSrc(null)} />
      ) : null}
    </section>
  );
}
