/**
 * Kopf der Spielbetriebsseite: gemeinsamer Kopf mit Sprache und Thema. Die Links zu den anderen
 * TCW-Apps stehen nur im Foto der Startseite (StartView), nicht hier.
 */
import type { JSX, ReactNode } from "react";
import { CompactHeader } from "@tcw/tournament-ui";

export const CM_RESERVATION_URL = "https://tcw-cm.sterostxc.ch/";

export function SiteHeader({ nav }: Readonly<{ nav: ReactNode }>): JSX.Element {
  return <CompactHeader nav={nav} />;
}
