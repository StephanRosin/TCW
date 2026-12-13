import { useEffect } from "react";
import type { HelferAuswertung } from "@tcw/shared";
import { CompactHeader, useI18n } from "@tcw/tournament-ui";
import { api } from "./api";
import { Helferpunkte } from "@tcw/tournament-ui/helferpunkte";
import "@tcw/shared/styles/helferpunkte.css";

const CLUB_SEITE = "https://tcw.sterostxc.ch";
const HELFER_APP = "https://helfer.sterostxc.ch/";
const load = () => api<HelferAuswertung>("/api/auswertung");

export function Auswertung() {
  const { t } = useI18n();
  useEffect(() => {
    document.title = t("app.documentTitle");
  }, [t]);

  return (
    <div className="oeffentlich">
      <CompactHeader>
        <a href={CLUB_SEITE}>{t("nav.club")} <span className="tcw-btn__icon" aria-hidden="true">↗</span></a>
        <a href={HELFER_APP}>{t("intro.cta")} <span className="tcw-btn__icon" aria-hidden="true">↗</span></a>
      </CompactHeader>

      <main className="inhalt">
        <Helferpunkte load={load} />
      </main>

      <footer className="fuss">
        <a href={CLUB_SEITE}>{t("footer.back")}</a>
      </footer>
    </div>
  );
}
