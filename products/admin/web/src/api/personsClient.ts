/** Personen (Modul "persons"): Liste, Zusammenführen, Fairgate-Import. */
import { request } from "./adminClient.js";

export interface Person {
  id: number;
  name: string;
  emails: string[];
  teams: number;
  mergeable: boolean;
  /** False once anonymised: never a merge target. */
  active: boolean;
  anonymisable: boolean;
}

export interface ImportRow {
  row: number;
  name: string;
  email: string | null;
  action: "known" | "link" | "create" | "decide";
  persons: Array<{ id: number; name: string }>;
  reason: string | null;
}

const post = <T,>(url: string, body: unknown): Promise<T> => request<T>(url, { method: "POST", body: JSON.stringify(body) });

/** The file as base64 (without the data-URL prefix); the server parses it, the browser only shows the result. */
export function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    // readAsDataURL always yields a string.
    reader.onload = () => resolve((reader.result as string).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(new Error("Datei konnte nicht gelesen werden.", { cause: reader.error }));
    reader.readAsDataURL(file);
  });
}

export const personsApi = {
  list: () => request<{ items: Person[] }>("/api/persons").then((d) => d.items),
  preview: (file: string) => post<{ items: ImportRow[] }>("/api/persons/import/preview", { file }).then((d) => d.items),
  apply: (file: string, create: number[], link: number[]) => post<{ linked: number; created: number }>("/api/persons/import/apply", { file, create, link }),
  merge: (from: number, into: number) => post("/api/persons/merge", { from, into }),
  /** revDSG Auskunft: everything stored about the person, as JSON. */
  data: (id: number) => request<unknown>(`/api/persons/${id}/data`),
  anonymise: (id: number) => post<{ cancelled: number }>(`/api/persons/${id}/anonymise`, {}),
};
