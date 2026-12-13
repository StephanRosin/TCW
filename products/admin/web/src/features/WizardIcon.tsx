import type { JSX } from "react";

const icons = {
 x:'M6 6l12 12M6 18 18 6',next:'M4 12h16m-7-7 7 7-7 7',back:'M20 12H4m7-7-7 7 7 7',
 check:'M4 12l5 5L20 6',ok:'M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0M7.5 12l3 3 6-6',
 edit:'m15 5 4 4M4 16 17 3q1-1 2 0l2 2q1 1 0 2L8 20l-5 1z',
 copy:'M9 9h12v12H9zM15 6V3H3v12h3',
 plus:'M12 4v16M4 12h16',calendar:'M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M8 14h2m4 0h2m-8 3h2',
 info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5m0-9v.3',
 save:'M5 3h12l4 4v14H3V3zM8 3v6h8V3M8 21v-8h8v8',
 bin:'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
 clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',
 list:'M9 6h12M9 12h12m-12 6h12M3 5l1 1 2-2M3 11l1 1 2-2M3 17l1 1 2-2',
 warn:'M12 3 2 21h20zM12 10v4m0 3v.1'
};

export type SymbolName = keyof typeof icons;
export function Icon({ name }: Readonly<{ name: SymbolName }>): JSX.Element {
  return <svg aria-hidden="true" viewBox="0 0 24 24"><path d={icons[name]} /></svg>;
}
