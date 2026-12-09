/**
 * Mehrsprachigkeit der öffentlichen Seite (DE/EN/FR/IT).
 *
 * Lädt die Übersetzungsressourcen als JSON, merkt die Sprache im Local Storage
 * und aktualisiert die UI ohne Full Page Reload. Bietet `t` (Schlüssel →
 * Text mit Interpolation) und `translateKnown` (kontextuelle Begriffe in Daten).
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type JSX,
  type ReactNode,
} from "react";
import {
  DEFAULT_LANGUAGE,
  LANGUAGE_STORAGE_KEY,
  SUPPORTED_LANGUAGES,
  translateKnownText,
  type Language,
} from "@tcw/shared";

type Translations = Record<string, string>;

/** Intl locale per UI language (Swiss variants; English as in the UK). */
export const LOCALES: Record<Language, string> = { de: "de-CH", en: "en-GB", fr: "fr-CH", it: "it-CH" };

interface I18nContextValue {
  language: Language;
  /** Intl locale of the language, for numbers and dates. */
  locale: string;
  t: (key: string, params?: Record<string, string | number>) => string;
  /** Plural: looks up `key.one`, `key.other` … by Intl.PluralRules; `{n}` is the count. */
  tp: (key: string, count: number, params?: Record<string, string | number>) => string;
  translateKnown: (value: string) => string;
  setLanguage: (language: Language) => void;
}

const I18nContext = createContext<I18nContextValue | null>(null);

function normalizeLanguage(value: string | null | undefined): Language | null {
  const candidate = (value ?? "").slice(0, 2).toLowerCase();
  return SUPPORTED_LANGUAGES.includes(candidate as Language) ? (candidate as Language) : null;
}

/** Local Storage kann fehlen oder werfen (Privatmodus, gesperrte Cookies); dann gilt die Browsersprache. */
function readStoredLanguage(): string | null {
  try {
    return localStorage.getItem(LANGUAGE_STORAGE_KEY);
  } catch (error) {
    console.warn("Gespeicherte Sprache nicht lesbar:", error);
    return null;
  }
}

function detectInitialLanguage(): Language {
  const stored = normalizeLanguage(readStoredLanguage());
  if (stored) return stored;
  for (const candidate of [navigator.language, ...(navigator.languages ?? [])]) {
    const detected = normalizeLanguage(candidate);
    if (detected) return detected;
  }
  return DEFAULT_LANGUAGE;
}

function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;
  let result = template;
  for (const [key, value] of Object.entries(params)) {
    result = result.replaceAll(`{${key}}`, String(value));
  }
  return result;
}

async function loadTranslations(language: Language): Promise<Translations> {
  const response = await fetch(`/i18n/${language}.json`, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Übersetzungen für "${language}" konnten nicht geladen werden.`);
  }
  return (await response.json()) as Translations;
}

/** Fest im Code: Ohne Übersetzungsdatei gibt es keine Texte, nur diesen Hinweis mit Neuladen. */
const LOAD_FAILED: Record<Language, { text: string; button: string }> = {
  de: { text: "Die Seite konnte nicht geladen werden.", button: "Neu laden" },
  en: { text: "The page could not be loaded.", button: "Reload" },
  fr: { text: "Impossible de charger la page.", button: "Recharger" },
  it: { text: "Impossibile caricare la pagina.", button: "Ricarica" },
};

function LoadFailed({ language }: Readonly<{ language: Language }>): JSX.Element {
  const { text, button } = LOAD_FAILED[language];
  return (
    <div role="alert" lang={language} style={{ padding: "1rem" }}>
      <p>{text}</p>
      <button type="button" className="tcw-btn" onClick={() => location.reload()}>{button}</button>
    </div>
  );
}

export function I18nProvider({ children }: Readonly<{ children: ReactNode }>): JSX.Element | null {
  const [language, setLanguageState] = useState<Language>(() => detectInitialLanguage());
  const [translations, setTranslations] = useState<Translations | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let active = true;
    loadTranslations(language)
      .then((loaded) => {
        if (active) {
          setTranslations(loaded);
          setLoadFailed(false);
          document.documentElement.lang = language;
        }
      })
      .catch((error: unknown) => {
        console.error(error);
        if (active) setLoadFailed(true);
      });
    return () => {
      active = false;
    };
  }, [language]);

  const setLanguage = useCallback((next: Language) => {
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    } catch (error) {
      // Die Wahl gilt dann nur bis zum Neuladen.
      console.warn("Sprache nicht speicherbar:", error);
    }
    setLanguageState(next);
  }, []);

  const value = useMemo<I18nContextValue>(() => {
    const t = (key: string, params?: Record<string, string | number>): string =>
      interpolate(translations?.[key] ?? key, params);
    const rules = new Intl.PluralRules(LOCALES[language]);
    const tp = (key: string, count: number, params?: Record<string, string | number>): string => {
      const form = `${key}.${rules.select(count)}`;
      return t(translations?.[form] === undefined ? `${key}.other` : form, { n: count, ...params });
    };
    return {
      language,
      locale: LOCALES[language],
      t,
      tp,
      translateKnown: (raw: string) => translateKnownText(raw, (key) => t(key)),
      setLanguage,
    };
  }, [language, translations, setLanguage]);

  if (!translations) {
    return loadFailed ? <LoadFailed language={language} /> : null;
  }

  // Sprachwechsel gescheitert: die alten Texte bleiben, der Hinweis sagt es.
  return (
    <I18nContext.Provider value={value}>
      {loadFailed && <LoadFailed language={language} />}
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n(): I18nContextValue {
  const context = useContext(I18nContext);
  if (!context) {
    throw new Error("useI18n muss innerhalb von <I18nProvider> verwendet werden.");
  }
  return context;
}
