import { useState, type JSX } from "react";
import { applyTheme, getStoredTheme, THEMES, type Theme } from "@tcw/ui-tokens";

const LABELS: Record<Theme, string> = { hell: "Hell", dunkel: "Dunkel" };

/** Hell/Dunkel switch shared by all TCW apps (classes from @tcw/ui-tokens/components.css). */
export function ThemeSwitch(): JSX.Element {
  const [theme, setTheme] = useState<Theme>(getStoredTheme);
  const choose = (next: Theme): void => {
    applyTheme(next);
    setTheme(next);
  };
  return (
    <div className="tcw-theme-switch" role="group" aria-label="Farbschema">
      {THEMES.map((option) => (
        <button key={option} type="button" aria-pressed={theme === option} onClick={() => choose(option)}>
          {LABELS[option]}
        </button>
      ))}
    </div>
  );
}
