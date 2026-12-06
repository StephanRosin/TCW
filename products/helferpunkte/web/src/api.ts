/** Fetch mit lesbarer Fehlermeldung: der Server schickt { error } zurück. */
export async function api<T>(pfad: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const antwort = await fetch(pfad, {
    ...rest,
    headers: json === undefined ? rest.headers : { "Content-Type": "application/json", ...rest.headers },
    body: json === undefined ? rest.body : JSON.stringify(json),
  });
  const text = await antwort.text();
  const daten = text ? (JSON.parse(text) as T & { error?: string }) : ({} as T & { error?: string });
  if (!antwort.ok) throw new Error(daten.error ?? `Server antwortet mit ${antwort.status}.`);
  return daten;
}

export const zahl = (wert: number): string => wert.toLocaleString("de-CH", { maximumFractionDigits: 1 });
