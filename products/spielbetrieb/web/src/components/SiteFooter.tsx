/**
 * Fussbereich: Impressum links, Layout-Schalter mittig, Datenstand rechts.
 * Der Schalter sitzt in beiden Layouts an derselben Stelle, damit er beim
 * Umschalten nicht springt.
 */
import type { JSX, ReactNode } from "react";
import { useI18n } from "../i18n/I18nProvider.js";

export function SiteFooter({ stand, extraControl }: Readonly<{ stand: string; extraControl?: ReactNode }>): JSX.Element {
  const { t } = useI18n();
  return (
    <footer className="site-footer">
      <div className="site-footer__inner">
        <span className="site-footer__side">
          {t("footer.imprint")}
        </span>
        {extraControl}
        {/* Ohne geladenen Datenstand bleibt die rechte Seite leer, statt ein festes Datum vorzutaeuschen. */}
        <span className={`${stand ? "stand-badge " : ""}site-footer__side site-footer__side--right`}>
          {stand ? t("app.stand", { value: stand }) : null}
        </span>
      </div>
    </footer>
  );
}
