import type { CSSProperties, ReactNode } from 'react';
const paths: Record<string, ReactNode> = {
 search: <><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></>,
 link: <><path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2"/></>,
 home: <path d="M3 11l9-7 9 7v9H14v-6h-4v6H3z" />,
 road: <><circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M8 19h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7"/></>,
 doc: <><path d="M14 3H5v18h14V8zM14 3v5h5M9 13h6M9 17h4"/></>,
 chat: <><path d="M17 8h1a3 3 0 0 1 0 6h-1M3 8h14v6a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5zM7 2v2M11 2v2"/></>,
 cal: <><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></>,
 bell: <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10 21h4"/>,
 book: <path d="M4 19V5a2 2 0 0 1 2-2h14v16H6a2 2 0 0 1-2-2zM4 17h16"/>,
 brief: <><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V3h6v4"/></>,
 bolt: <path d="M13 2L4 14h7l-1 8 9-12h-7z"/>,
 user: <><circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/></>,
 trash: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>,
 up: <path d="M12 16V4M6 10l6-6 6 6M4 20h16"/>,
 building: <path d="M4 21V5h10v16M14 9h6v12M8 9h2M8 13h2M8 17h2"/>,
 pin: <path d="M12 21s-7-6.5-7-12a7 7 0 0 1 14 0c0 5.5-7 12-7 12zM12 7a2 2 0 1 0 0 4a2 2 0 1 0 0-4"/>,
 flag: <path d="M5 21V4M5 4h11l-2 4 2 4H5"/>,
 check: <path d="M9 12l2 2 4-4M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18"/>,
 code: <path d="M8 9l-4 3 4 3M16 9l4 3-4 3M14 5l-4 14"/>,
 money: <path d="M12 3v18M17 7H9.5a3 3 0 0 0 0 6h5a3 3 0 0 1 0 6H6"/>,
 people: <path d="M9 11a3 3 0 1 0 0-6a3 3 0 1 0 0 6M3 20a6 6 0 0 1 12 0M17 11a2.5 2.5 0 1 0 0-5M21 19a5 5 0 0 0-4-5"/>,
 chevron: <path d="M6 9l6 6 6-6"/>,
 chevronLeft: <path d="M15 6l-6 6 6 6"/>,
 lock: <><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></>,
 bookmark: <path d="M7 3h10v18l-5-4-5 4z"/>,
 warn: <path d="M12 3l10 18H2zM12 10v5M12 18h.01"/>,
 refresh: <><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></>,
 settings: <><path d="M10.10 5.37L10.56 2.91L13.44 2.91L13.90 5.37A6.9 6.9 0 0 1 15.35 5.97L17.41 4.56L19.44 6.59L18.03 8.65A6.9 6.9 0 0 1 18.63 10.10L21.09 10.56L21.09 13.44L18.63 13.90A6.9 6.9 0 0 1 18.03 15.35L19.44 17.41L17.41 19.44L15.35 18.03A6.9 6.9 0 0 1 13.90 18.63L13.44 21.09L10.56 21.09L10.10 18.63A6.9 6.9 0 0 1 8.65 18.03L6.59 19.44L4.56 17.41L5.97 15.35A6.9 6.9 0 0 1 5.37 13.90L2.91 13.44L2.91 10.56L5.37 10.10A6.9 6.9 0 0 1 5.97 8.65L4.56 6.59L6.59 4.56L8.65 5.97A6.9 6.9 0 0 1 13.90 5.37Z"/><circle cx="12" cy="12" r="3"/></>,
};
export function Icon({ name, style }: { name: string; style?: CSSProperties }) {
 return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={style}>{paths[name] || paths.doc}</svg>;
}
