import type { TourChapter } from './types';
import { WORKSPACE_CHAPTERS } from './chapters/workspace';
import { CRM_CHAPTERS } from './chapters/crm';
import { CONNECTION_CHAPTERS } from './chapters/connections';

/**
 * The whole course, in the order the course page lists it. Loaded lazily by
 * engine.ts so the chapter text never weighs on the first page load.
 * Validated by tests/guide-chapters.test.ts (ids, limits, every target).
 */
export const COURSE: TourChapter[] = [...WORKSPACE_CHAPTERS, ...CRM_CHAPTERS, ...CONNECTION_CHAPTERS];
