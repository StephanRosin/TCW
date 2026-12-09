import { useCallback, useState, type JSX } from "react";

export interface StatusInfo {
  text: string;
  isError: boolean;
  /** Neutraler Hinweis: hat geklappt, aber nichts bewirkt. */
  info?: boolean;
}

export function useStatus(): {
  status: StatusInfo | null;
  showOk: (text: string) => void;
  showError: (text: string) => void;
  showInfo: (text: string) => void;
  clear: () => void;
} {
  const [status, setStatus] = useState<StatusInfo | null>(null);
  return {
    status,
    showOk: useCallback((text: string) => setStatus({ text, isError: false }), []),
    showError: useCallback((text: string) => setStatus({ text, isError: true }), []),
    showInfo: useCallback((text: string) => setStatus({ text, isError: false, info: true }), []),
    clear: useCallback(() => setStatus(null), []),
  };
}

export function StatusMessage({ status }: Readonly<{ status: StatusInfo | null }>): JSX.Element | null {
  if (!status) {
    return null;
  }
  if (status.isError) return <div className="msg msg--err" role="alert">{status.text}</div>;
  return <output className={status.info ? "msg msg--info" : "msg msg--ok"}>{status.text}</output>;
}

/** A failed load: announced at once, with a retry where the caller can reload. */
export function LoadError({ text, onRetry }: Readonly<{ text: string; onRetry?: () => void }>): JSX.Element {
  return (
    <div className="msg msg--err" role="alert">
      {text}{" "}
      {onRetry && <button type="button" className="btn" onClick={onRetry}>Erneut laden</button>}
    </div>
  );
}
