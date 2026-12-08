/**
 * Sprachwahl mit Flaggen für alle unterstützten Sprachen. Der Name steht im aria-label,
 * weil die Beschriftung im Header ausgeblendet ist.
 */
import type { JSX } from "react";
import { SUPPORTED_LANGUAGES, type Language } from "@tcw/shared";
import { useI18n } from "./I18nProvider.js";

const FLAGS: Record<Language, string> = {
  de: "🇩🇪",
  en: "🇬🇧",
  fr: "🇫🇷",
  it: "🇮🇹",
};

export function LanguageSwitch(): JSX.Element {
  const { language, setLanguage, t } = useI18n();
  return (
    <div className="lang-switch" role="group" aria-label={t("footer.language")}>
      {SUPPORTED_LANGUAGES.map((code) => (
        <button
          key={code}
          type="button"
          className="lang-switch__btn"
          aria-pressed={code === language}
          aria-label={t(`language.${code}`)}
          onClick={() => setLanguage(code)}
        >
          <span className="lang-switch__flag" aria-hidden="true">
            {FLAGS[code]}
          </span>
          <span className="lang-switch__label">{t(`language.${code}`)}</span>
        </button>
      ))}
    </div>
  );
}
