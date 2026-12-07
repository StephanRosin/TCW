/**
 * Themenwahl Hell/Dunkel: zwei Knöpfe im Header, Optik aus @tcw/ui-tokens/components.css.
 */
import { useState, type JSX } from "react";
import { useI18n } from "./I18nProvider.js";
import { THEMES, applyTheme, getStoredTheme, type Theme } from "./theme.js";

export function ThemeSwitch(): JSX.Element {
  const { t } = useI18n();
  const [active, setActive] = useState<Theme>(() => getStoredTheme());

  const choose = (theme: Theme): void => {
    applyTheme(theme);
    setActive(theme);
  };

  return (
    // theme-switch: waidcup.css setzt den Schalter im Handy-Header über diese Klasse ins Raster.
    <div className="tcw-theme-switch theme-switch" role="group" aria-label={t("theme.label")}>
      {THEMES.map((theme) => (
        <button key={theme} type="button" aria-pressed={theme === active} onClick={() => choose(theme)}>
          {t(`theme.${theme}`)}
        </button>
      ))}
    </div>
  );
}
