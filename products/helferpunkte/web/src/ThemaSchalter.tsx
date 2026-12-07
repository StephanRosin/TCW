import { useState } from "react";
import { applyTheme, getStoredTheme, type Theme } from "@tcw/ui-tokens";

const THEMEN: Array<[Theme, string]> = [
  ["hell", "Hell"],
  ["dunkel", "Dunkel"],
];

/** Hell/Dunkel-Umschalter im Kopf, gleiches Markup wie in allen TCW-Apps (.tcw-theme-switch). */
export function ThemaSchalter() {
  const [thema, setThema] = useState<Theme>(getStoredTheme);
  const waehlen = (neu: Theme) => {
    applyTheme(neu);
    setThema(neu);
  };
  return (
    <div className="tcw-theme-switch" role="group" aria-label="Farbthema">
      {THEMEN.map(([wert, text]) => (
        <button key={wert} type="button" aria-pressed={thema === wert} onClick={() => waehlen(wert)}>
          {text}
        </button>
      ))}
    </div>
  );
}
