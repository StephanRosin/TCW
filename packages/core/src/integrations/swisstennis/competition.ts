/** Wettbewerbs-Varianten der team-basierten Swisstennis-Resultate. */
export interface Competition {
  /** Wert des API-Parameters `competition`. */
  code: "ic" | "hic";
  /** Team-Challenge kennt keine Auf-/Abstiegsrunden – dann keine Bracket-Abfrage. */
  hasBrackets: boolean;
  /** Pfadsegment der öffentlichen mytennis.ch-Seiten. */
  mytennisPath: string;
}

export const INTERCLUB: Competition = { code: "ic", hasBrackets: true, mytennisPath: "interclub" };

export const TEAM_CHALLENGE: Competition = { code: "hic", hasBrackets: false, mytennisPath: "team-challenge" };
