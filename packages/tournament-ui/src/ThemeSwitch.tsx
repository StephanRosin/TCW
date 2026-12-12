/**
 * Themenwahl Hell/Dunkel: zwei Knöpfe im Header, Optik aus @tcw/ui-tokens/components.css.
 */
import { useState, type JSX } from "react";
import { useI18n } from "./I18nProvider.js";
import { THEMES, applyTheme, getStoredTheme, type Theme } from "./theme.js";

export function ThemeSwitch({ compact = false }: Readonly<{ compact?: boolean }> = {}): JSX.Element {
  const { t } = useI18n();
  const [active, setActive] = useState<Theme>(() => getStoredTheme());

  const choose = (theme: Theme): void => {
    applyTheme(theme);
    setActive(theme);
  };

  if (compact) {
    const target = active === "hell" ? "dunkel" : "hell";
    const label = t(`theme.${target}`);
    return (
      <button type="button" className="compact-theme" title={label} aria-label={label} onClick={() => choose(target)}>
        <svg aria-hidden="true" viewBox="0 0 24 24">
          {target === "dunkel" ? <path d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z" /> :
            <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" /></>}
        </svg>
      </button>
    );
  }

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
