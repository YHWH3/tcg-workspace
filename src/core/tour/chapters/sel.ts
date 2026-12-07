/**
 * Selector helpers for chapter content. Every selector built here is checked
 * against the source by tests/guide-chapters.test.ts, so a renamed label or a
 * removed anchor fails CI instead of silently leaving a step with nothing to
 * point at.
 */

/** A stable `data-tour` anchor. */
export const T = (id: string) => `[data-tour="${id}"]`;
/** An element by its accessible name (aria-label). */
export const A = (label: string, tag = '') => `${tag}[aria-label="${label}"]`;
/** An element whose visible text is exactly `label` (default: buttons, links, tabs). */
export const X = (label: string, css = '') => `text:${css}|${label}`;
/** An element whose visible text starts with `label`. */
export const XS = (label: string, css = '') => `text^:${css}|${label}`;

/** Workspace menu item: sidebar on wide screens, bottom tab on phones. */
export const wsNav = (path: string) => [T(`nav:${path}`), T(`tab:${path}`)];
/** CRM menu item: side rail, bottom tab, or the More sheet on phones. */
export const crmNav = (path: string) => [T(`crm-nav:${path}`), T(`crm-tab:${path}`), T(`crm-more:${path}`)];
/** Admin Center menu item (drawer on phones). */
export const adminNav = (path: string) => [T(`admin-nav:${path}`)];
/** A Settings section, by its title. */
export const settings = (title: string) => T(`settings:${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`);

/** CRM sections that live in the bottom tab bar on phones (others are under More). */
export const CRM_TABS = new Set(['/crm', '/crm/conversations', '/crm/people']);
