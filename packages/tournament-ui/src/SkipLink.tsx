/**
 * „Zum Inhalt“: erster Tab-Stopp der Seite, springt über Kopf und Tableiste auf <main id="main">.
 * Die Apps routen über den Hash, ein normales #main würde die Ansicht wechseln; deshalb wird
 * der Fokus direkt gesetzt (main braucht dafür tabIndex={-1}).
 */
import type { JSX } from "react";
import { useI18n } from "./I18nProvider.js";

export const MAIN_ID = "main";

export function SkipLink(): JSX.Element {
  const { t } = useI18n();
  return (
    <a
      className="skip-link"
      href={`#${MAIN_ID}`}
      onClick={(event) => {
        event.preventDefault();
        document.getElementById(MAIN_ID)?.focus();
      }}
    >
      {t("app.skipToContent")}
    </a>
  );
}
