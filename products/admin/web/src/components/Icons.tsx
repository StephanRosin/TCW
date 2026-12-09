/** Line icons on a 24 grid in currentColor; decorative (aria-hidden): the control around them carries the name. */
import type { JSX } from "react";

const base = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

export const PencilIcon = (): JSX.Element => <svg {...base}><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z" /><path d="m13.5 6.5 4 4" /></svg>;
export const EyeIcon = (): JSX.Element => <svg {...base}><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>;
export const EyeOffIcon = (): JSX.Element => (
  <svg {...base}><path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-2.6 3.5M6.6 6.6C3.7 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /><path d="m3 3 18 18" /></svg>
);
/** Closed: the shackle sits in the body. Open: it swings up and away to the left. */
export const LockIcon = (): JSX.Element => <svg {...base}><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>;
export const LockOpenIcon = (): JSX.Element => <svg {...base}><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 7.8-1.3" /></svg>;
export const MailIcon = (): JSX.Element => <svg {...base}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>;
/** Marks a button whose action sends mail: the envelope for the eye, the words for screen readers. */
export const MailMark = (): JSX.Element => <><MailIcon /><span className="sr-only">, schickt Mail</span></>;
