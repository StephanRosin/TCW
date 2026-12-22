/** Die Vorschau lädt nur ein Standbild. Die Tour und ihre vier Displays starten auf Klick. */
import { useCallback, useRef, useState, type JSX } from "react";
import { useI18n } from "@tcw/tournament-ui";
import { useIsMobile } from "../../hooks/useIsMobile.js";
import { useScreenDriver } from "./screenDriver.js";

export function TourView(): JSX.Element {
  const { t, language } = useI18n();
  const [started, setStarted] = useState(false);
  const [failed, setFailed] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const isMobile = useIsMobile();
  const getWindow = useCallback(() => iframeRef.current?.contentWindow ?? null, []);
  useScreenDriver(getWindow, t, language, started && !failed && !isMobile);

  if (isMobile) {
    return (
      <section className="tour tour--intro">
        <h2 className="tour__title">{t("nav.tour")}</h2>
        <p className="tour__lead">{t("tour.desktopOnly")}</p>
      </section>
    );
  }

  if (!started) {
    return (
      <section className="tour tour--preview">
        <div>
          <h2 className="tour__title">TC Waidberg</h2>
          <p className="tour__lead">{t("tour.startHint")}</p>
        </div>
        <button type="button" className="tcw-btn tcw-btn--primary tour__start" onClick={() => setStarted(true)}>
          {t("tour.start")}
        </button>
      </section>
    );
  }

  return (
    <section className="tour tour--running">
      {failed ? (
        <div className="tour__error">
          <p>{t("tour.loadError")}</p>
          <button type="button" className="tcw-btn tcw-btn--primary tour__start" onClick={() => setFailed(false)}>
            {t("tour.start")}
          </button>
        </div>
      ) : (
        <iframe
          ref={iframeRef}
          className="tour__frame"
          key={language}
          src={`/tcw3d/index.html?lang=${language}`}
          title={t("nav.tour")}
          allow="fullscreen"
          onLoad={() => {
            const tour = getWindow();
            if (tour && "__tcw" in tour) iframeRef.current?.scrollIntoView({ block: "nearest" });
            else setFailed(true);
          }}
          onError={() => setFailed(true)}
        />
      )}
    </section>
  );
}
