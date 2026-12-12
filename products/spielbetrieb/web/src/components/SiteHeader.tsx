/**
 * Kopf der Spielbetriebsseite: gemeinsamer SiteHeader mit CM-Reservation und Helfereinsatz.
 */
import type { JSX } from "react";
import { CompactHeader } from "@tcw/tournament-ui";
import { useI18n } from "../i18n/I18nProvider.js";

export const CM_RESERVATION_URL = "https://tcw-cm.sterostxc.ch/";

export function SiteHeader(): JSX.Element {
  const { t } = useI18n();
  return (
    <CompactHeader>
      <a href={CM_RESERVATION_URL} target="_blank" rel="noopener noreferrer">
        {t("nav.cmReservation")} <span className="tcw-btn__icon" aria-hidden="true">↗</span>
      </a>
      <a href="https://helfer.sterostxc.ch/" target="_blank" rel="noopener noreferrer">
        {t("nav.helfereinsatz")} <span className="tcw-btn__icon" aria-hidden="true">↗</span>
      </a>
    </CompactHeader>
  );
}
