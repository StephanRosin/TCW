import de from "./de.json";
import en from "./en.json";
import fr from "./fr.json";
import it from "./it.json";
import { createContext, useContext } from "react";
export const copy = { de, en, fr, it };
export type Language = keyof typeof copy;
export const LanguageContext = createContext<Language>("de");
export function useCopy() {
  const lang = useContext(LanguageContext);
  const t = copy[lang];
  const num = (value: number, digits = 1) =>
    value.toLocaleString(lang === "de" ? "de-CH" : lang, { maximumFractionDigits: digits });
  const kg = (v: number) => num(v) + " kg (" + num(v * 2.20462) + " lb)";
  return { t, num, kg, lang };
}
