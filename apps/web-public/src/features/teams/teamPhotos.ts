/**
 * Zuordnung Team-ID → Teamfoto. Die ID bleibt beim Umbenennen eines Teams
 * (Liga, Kategorie) gleich, der Name nicht. Die Dateien liegen unter
 * `public/team-photos/<file>.<ext>`, die verkleinerte Panel-Version unter
 * `public/team-photos/panel/<file>.jpg`. Teams ohne Foto fehlen hier.
 *
 * focusY = vertikaler Bildausschnitt (background-position-y), so gewählt, dass
 * die Köpfe nicht abgeschnitten werden. zoom = optionales background-size,
 * nur wo `cover` die Personen zu klein zeigt.
 */
interface TeamPhoto {
  file: string;
  ext: string;
  focusY: string;
  zoom?: string;
}

const PHOTOS: Record<number, TeamPhoto> = {
  1: { file: "damen-aktiv-nlc", ext: "jpeg", focusY: "42%" },
  2: { file: "damen-aktiv-1-liga", ext: "jpeg", focusY: "32%" },
  3: { file: "damen-aktiv-2-liga", ext: "jpeg", focusY: "30%" },
  4: { file: "damen-30-nlc", ext: "jpeg", focusY: "50%" },
  5: { file: "damen-30-1-liga", ext: "png", focusY: "38%" },
  6: { file: "damen-30-3-liga", ext: "jpeg", focusY: "30%" },
  7: { file: "herren-aktiv-nlc", ext: "jpeg", focusY: "90%", zoom: "125% auto" },
  8: { file: "herren-aktiv-1-liga", ext: "jpeg", focusY: "30%" },
  9: { file: "herren-aktiv-2-liga", ext: "jpeg", focusY: "32%" },
  10: { file: "herren-35-nlc", ext: "jpg", focusY: "33%" },
  11: { file: "herren-35-1-liga", ext: "jpeg", focusY: "35%" },
  12: { file: "herren-35-2-liga", ext: "jpeg", focusY: "37%" },
  13: { file: "herren-55-2-liga", ext: "jpeg", focusY: "35%" },
  14: { file: "herren-45-1-liga", ext: "jpeg", focusY: "30%" },
};

/** Foto-URL des Teams (volle Auflösung, für das Modal) oder null. */
export function teamPhotoUrl(teamId: number): string | null {
  const photo = PHOTOS[teamId];
  return photo ? `/team-photos/${photo.file}.${photo.ext}` : null;
}

/**
 * Verkleinerte Panel-Version (max. 900px, JPEG) für den Karten-Hintergrund –
 * lädt deutlich schneller als das Original.
 */
export function teamPhotoPanelUrl(teamId: number): string | null {
  const photo = PHOTOS[teamId];
  return photo ? `/team-photos/panel/${photo.file}.jpg` : null;
}

/** Vertikaler Fokus (background-position-y) des Teamfotos oder null. */
export function teamPhotoFocusY(teamId: number): string | null {
  return PHOTOS[teamId]?.focusY ?? null;
}

/** Optionaler Zoom (background-size) des Teamfotos oder null (=> cover). */
export function teamPhotoZoom(teamId: number): string | null {
  return PHOTOS[teamId]?.zoom ?? null;
}
