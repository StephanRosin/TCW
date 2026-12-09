/** Fetch mit lesbarer Fehlermeldung: der Server schickt { error } zurück. */
export async function api<T>(pfad: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const antwort = await fetch(pfad, {
    ...rest,
    headers: json === undefined ? rest.headers : { "Content-Type": "application/json", ...rest.headers },
    body: json === undefined ? rest.body : JSON.stringify(json),
  });
  const text = await antwort.text();
  let daten = {} as T & { error?: string };
  try {
    if (text) daten = JSON.parse(text) as T & { error?: string };
  } catch {
    // Eine HTML-Fehlerseite vom Proxy (502, 504, 413) ist kein JSON: bei einem Fehler zählt dann nur der Status.
    if (antwort.ok) throw new Error(`Unerwartete Antwort vom Server (${antwort.status}, kein JSON).`);
  }
  if (!antwort.ok) throw new Error(daten.error ?? `Server antwortet mit ${antwort.status}.`);
  return daten;
}

export const zahl = (wert: number): string => wert.toLocaleString("de-CH", { maximumFractionDigits: 1 });
