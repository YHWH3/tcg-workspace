/**
 * Guided course content model. Chapters are plain data (no imports from apps/*),
 * so the CRM and Admin chapters can live in core without crossing the CRM
 * isolation boundary (tests/crm-isolation.test.ts).
 */

/** Which surface a step needs open; shells register controllers in surfaces.ts. */
export type TourSurface = 'workspace-menu' | 'crm-more' | 'admin-drawer' | 'app-switcher' | 'palette' | 'user-menu';

export type TourPart = 'workspace' | 'crm' | 'connections' | 'admin';

export interface TourStep {
  /** Stable id: never reuse an id for different content. */
  id: string;
  title: string;
  /** Plain language. `**bold**` marks on-screen labels. */
  body: string;
  /** How this matters at The Common Ground. */
  tcg?: string;
  /**
   * Route to show first. Tokens are resolved against local data:
   * `@board:<templateDbKey>`, `@record:<templateDbKey>`, `@page:<exact title>`.
   * Omit to stay on the current route.
   */
  route?: string;
  /** Element(s) to highlight, first visible match wins. `[data-tour~=x]` is preferred. */
  target?: string | string[];
  /** Override for compact (phone) layout; `null` means no highlight on phones. */
  compactTarget?: string | string[] | null;
  /** Surface to open for this step (closed again when the step ends). */
  open?: TourSurface;
  compactOpen?: TourSurface;
  /** Shown instead of the highlight when the target is not on screen. */
  missing?: string;
  /** Only show this step on one layout. */
  only?: 'compact' | 'wide';
}

export interface TourChapter {
  id: string;
  part: TourPart;
  title: string;
  /** One sentence for the course page. */
  summary: string;
  /** Route prefix where the "quick guide for this section" offer may appear. */
  section?: string;
  /** Hidden unless the account is a workspace owner/admin. */
  requires?: 'admin';
  steps: TourStep[];
}

export const PART_LABEL: Record<TourPart, string> = {
  workspace: 'Workspace',
  crm: 'CRM',
  connections: 'How it all connects',
  admin: 'Admin Center',
};
