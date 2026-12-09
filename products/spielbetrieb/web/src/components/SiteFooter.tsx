/**
 * Fussbereich: Impressum links, Datenstand rechts.
 */
import type { JSX } from "react";
import { useI18n } from "../i18n/I18nProvider.js";

export function SiteFooter({ stand }: Readonly<{ stand: string }>): JSX.Element {
  const { t } = useI18n();
  return (
    <footer className="site-footer">
      <div className="site-footer__inner">
        <span className="site-footer__side">
          {t("footer.imprint")}
        </span>
        {/* Ohne geladenen Datenstand bleibt die rechte Seite leer, statt ein festes Datum vorzutäuschen. */}
        <span className={`${stand ? "stand-badge " : ""}site-footer__side site-footer__side--right`}>
          {stand ? t("app.stand", { value: stand }) : null}
        </span>
      </div>
    </footer>
  );
}
