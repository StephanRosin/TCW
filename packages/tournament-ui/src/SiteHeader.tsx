/**
 * Kopf aller öffentlichen TCW-Seiten: Logo, „TC Waidberg“ über dem Titel, optionale Link-Buttons
 * (.tcw-btn), daneben Sprache über Theme. Optik: @tcw/shared/styles/header.css.
 */
import type { JSX, ReactNode } from "react";
import { LanguageSwitch } from "./LanguageSwitch.js";
import { ThemeSwitch } from "./ThemeSwitch.js";

export function SiteHeader({ title, children }: Readonly<{ title: string; children?: ReactNode }>): JSX.Element {
  return (
    <header className="site-header">
      <div className="container">
        <div className="site-header__top">
          <div className="brand">
            <img className="brand__logo" src="/logo-tcw.png" alt="TC Waidberg" />
            <div>
              <div className="brand__eyebrow">TC Waidberg</div>
              <div className="brand__title">{title}</div>
            </div>
          </div>
          <div className={children ? "site-header__controls" : "site-header__controls site-header__controls--plain"}>
            {children}
            <div className="site-header__switches">
              <LanguageSwitch />
              <ThemeSwitch />
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
