import { useEffect, useRef, type JSX, type ReactNode } from "react";
import { SUPPORTED_LANGUAGES } from "@tcw/shared";
import { useI18n } from "./I18nProvider.js";
import { ThemeSwitch } from "./ThemeSwitch.js";

/** Native disclosure with dismissal on outside click, focus change, selection or Escape. */
export function CompactMenu({ label, trigger, children }: Readonly<{
  label: string; trigger: ReactNode; children: ReactNode;
}>): JSX.Element {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    function dismiss(e: Event): void {
      if (menu?.open && e.target instanceof Node && !menu.contains(e.target)) menu.open = false;
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, []);
  return (
    <details ref={ref} className="compact-menu" onKeyDown={(e) => {
      if (e.key === "Escape" && e.currentTarget.open) {
        e.currentTarget.open = false;
        e.currentTarget.querySelector("summary")?.focus();
      }
    }} onClick={(e) => {
      if (e.target instanceof Element && e.target.closest("a,button")) {
        e.currentTarget.open = false;
        e.currentTarget.querySelector("summary")?.focus();
      }
    }}>
      <summary aria-label={label} title={label}>{trigger}</summary>
      <div className="compact-menu__panel">{children}</div>
    </details>
  );
}

export function CompactHeader({ children, help = false }: Readonly<{ children: ReactNode; help?: boolean }>): JSX.Element {
  const { language, setLanguage, t } = useI18n();
  const label = t(help ? "help.menu" : "nav.links");
  const icon = (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      {help ? <><circle cx="12" cy="12" r="10" /><path d="M9 9a3 3 0 1 1 5 2.2c-1.5 1.1-2 1.3-2 2.8m0 3h.01" /></>
        : <path d="M3 6h18M3 12h18M3 18h18" />}
    </svg>
  );
  return (
    <header className="compact-header">
      <div className="compact-header__inner">
        <strong><img src="/logo-tcw.png" alt="" />TC Waidberg</strong>
        <div className="compact-header__links">{children}</div>
        <label className="compact-language">
          {language.toUpperCase()}
          <select aria-label={t("footer.language")} value={language} onChange={(e) => {
            const code = SUPPORTED_LANGUAGES.find((item) => item === e.target.value);
            if (code) setLanguage(code);
          }}>
            {SUPPORTED_LANGUAGES.map((code) => <option key={code} value={code}>{t(`language.${code}`)}</option>)}
          </select>
        </label>
        <ThemeSwitch compact />
        <CompactMenu label={label} trigger={icon}>{children}</CompactMenu>
      </div>
    </header>
  );
}
