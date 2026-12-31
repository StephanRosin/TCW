/**
 * Gemeinsame Low-Level-HTTP-Anfrage an Swisstennis-Hosts (Wettbewerbs-API und
 * MyTennis-Spielersuche). Einziger Netzwerk-Einstieg: setzt Timeout/Abbruch
 * und prüft den Statuscode. Das Parsen bleibt beim Aufrufer.
 */
export interface SwisstennisRequestOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
}

/** Nicht-200-Antwort von Swisstennis; der Status erlaubt es, 404 gezielt zu behandeln. */
export class SwisstennisHttpError extends Error {
  constructor(
    readonly status: number,
    url: string,
    reason = "",
  ) {
    super([`Swisstennis antwortete mit HTTP ${status} für ${url}`, reason].filter(Boolean).join(": "));
    this.name = "SwisstennisHttpError";
  }
}

/** Führt eine Anfrage mit Timeout aus und wirft bei Nicht-200-Status. */
export async function requestSwisstennis(url: string, options: SwisstennisRequestOptions): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs);
  try {
    const response = await fetch(url, {
      method: options.method ?? "GET",
      headers: options.headers,
      body: options.body,
      signal: controller.signal,
    });
    if (!response.ok) {
      // Die Interclub-API meldet jeden Fehler ihres Hintersystems als 500, dessen Status steht nur im Text.
      const reason = (await response.text()).slice(0, 200);
      const upstream = /Upstream responded with HTTP (\d{3})/.exec(reason)?.[1];
      throw new SwisstennisHttpError(upstream ? Number(upstream) : response.status, url, reason);
    }
    return response;
  } finally {
    clearTimeout(timeout);
  }
}
