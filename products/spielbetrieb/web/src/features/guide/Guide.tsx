import { useEffect } from "react";
import { useI18n } from "../../i18n/I18nProvider.js";
import { LanguageContext } from "./copy.js";
import { Pages, pages } from "./Pages.js";
import "./guide.css";

export default function Guide({ hash }: { hash: string }) {
  const { language } = useI18n();
  const page = hash.endsWith("/physics") ? "tips" : (pages.find((id) => hash.endsWith("/" + id)) ?? "home");
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [page]);
  return (
    <LanguageContext.Provider value={language}>
      <Pages key={page} page={page} />
    </LanguageContext.Provider>
  );
}
