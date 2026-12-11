import { useEffect } from 'react';

/**
 * Sets the browser-tab / history / screen-reader page title (WCAG 2.4.2) while the
 * caller is mounted, and restores the previous one on unmount. Every Workspace and
 * Admin Center screen used to be titled just "Workspace", so open tabs, history and
 * the title a screen reader announces on navigation could not tell screens apart.
 * Pass `null` to leave the title alone (a deeper component owns it).
 */
export function useDocumentTitle(title: string | null | undefined, suffix = 'Workspace') {
  useEffect(() => {
    const clean = title?.trim();
    if (!clean) return;
    const previous = document.title;
    document.title = clean === suffix ? suffix : `${clean} — ${suffix}`;
    return () => {
      document.title = previous;
    };
  }, [title, suffix]);
}

/** Labels for Workspace routes that are not served by a module nav item. */
const EXTRA_ROUTE_TITLES: Array<[string, string]> = [
  ['/forms', 'Form operations'],
  ['/tasks', 'My tasks'],
  ['/settings', 'Settings'],
  ['/ai', 'AI'],
  ['/capture', 'Quick capture'],
  ['/spaces', 'Space'],
];

/** Title for a Workspace path, or null when a deeper component (a page, a board) sets its own. */
export function workspaceRouteTitle(pathname: string, navItems: ReadonlyArray<{ path: string; label: string }>): string | null {
  if (pathname === '/' || pathname.startsWith('/pages/')) return null; // the page names itself
  if (/^\/boards\/[^/]+/.test(pathname)) return null; // the board names itself
  const hit = [...navItems.map((n) => [n.path, n.label] as [string, string]), ...EXTRA_ROUTE_TITLES].find(
    ([path]) => pathname === path || pathname.startsWith(`${path}/`),
  );
  return hit ? hit[1] : null;
}
