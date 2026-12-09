/**
 * Kapselt das wiederkehrende Mutations-Muster im Admin: Busy-Zustand,
 * Erfolg-/Fehlermeldung und optionales Neuladen nach Erfolg.
 */
import { useCallback, useState } from "react";
import { toErrorMessage } from "@tcw/shared";
import { useStatus, type StatusInfo } from "./components/Status.js";

export interface Mutation {
  status: StatusInfo | null;
  busy: boolean;
  /**
   * successMessage may be a function: it runs after the action, so it can report the action's result.
   * `{ info }` statt Text zeigt einen neutralen Hinweis (die Aktion lief, hat aber nichts bewirkt).
   */
  run: (action: () => Promise<unknown>, successMessage: SuccessMessage) => Promise<void>;
  /** Zeigt eine Fehlermeldung ohne Aktion (z. B. clientseitige Validierung). */
  fail: (message: string) => void;
}

type SuccessMessage = string | (() => string | { info: string });

export function useMutation(onSuccess?: () => void): Mutation {
  const { status, showOk, showError, showInfo } = useStatus();
  const [busy, setBusy] = useState(false);

  const run = useCallback(
    async (action: () => Promise<unknown>, successMessage: SuccessMessage) => {
      setBusy(true);
      try {
        await action();
        const message = typeof successMessage === "function" ? successMessage() : successMessage;
        if (typeof message === "string") showOk(message);
        else showInfo(message.info);
        onSuccess?.();
      } catch (error) {
        showError(toErrorMessage(error));
      } finally {
        setBusy(false);
      }
    },
    [onSuccess, showOk, showError, showInfo],
  );

  return { status, busy, run, fail: showError };
}
