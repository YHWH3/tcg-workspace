import { lazy, Suspense, useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router';
import { GraduationCap, X } from 'lucide-react';
import { useIsMobile } from '../mobile';
import { useStore } from '../store';
import { declineOffer, setWelcome, shouldOfferWelcome } from '../../../shared/guide';
import { loadCourse, startChapter, useTour, visibleChapters } from './engine';
import { guideProgressStore, updateGuideProgress } from './progress';

const TourLayer = lazy(() => import('./TourLayer'));

/** Routes where no guide prompt may ever appear on its own. */
const QUIET = [/^\/capture/, /^\/guide/, /^\/ai\/chat/, /^\/admin\/security/];
// `/` redirects to the first page, so a page route counts as the Workspace home.
const isHome = (p: string) => p === '/' || /^\/pages\/[^/]+$/.test(p) || /^\/crm\/?$/.test(p) || /^\/admin\/?$/.test(p);

function busy(): boolean {
  // Never interrupt: an open dialog/sheet, a focused text field, or an active upload/recording.
  if (document.querySelector('[aria-modal="true"]')) return true;
  const a = document.activeElement as HTMLElement | null;
  return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable);
}

/**
 * Mounted once per shell (Workspace, CRM, Admin). Renders the running tour,
 * the first-run welcome card (non-blocking, home routes only, one prompt at a
 * time) and — once someone has opted in — a one-time "quick guide for this
 * section" offer the first time they open a section.
 */
export function TourHost() {
  const { active, finished, chapters } = useTour();
  const { progress, loaded, userId } = useStore(guideProgressStore);
  const location = useLocation();
  const compact = useIsMobile();
  const [ready, setReady] = useState(false);

  // Prompts wait a moment after each navigation and only appear when the reader is not busy.
  useEffect(() => {
    setReady(false);
    const t = setTimeout(() => setReady(true), 2500);
    return () => clearTimeout(t);
  }, [location.pathname]);
  const [, force] = useState(0);
  useEffect(() => {
    if (!ready) return;
    const i = setInterval(() => force((n) => n + 1), 1500);
    return () => clearInterval(i);
  }, [ready]);

  // Opted-in readers get section offers, which need chapter metadata.
  useEffect(() => { if (progress.welcome === 'started' && !chapters) void loadCourse(); }, [progress.welcome, chapters]);

  const path = location.pathname;
  const quiet = !userId || !loaded || !!active || !!finished || !ready || QUIET.some((r) => r.test(path)) || new URLSearchParams(location.search).has('shared');
  let prompt: { kind: 'welcome' } | { kind: 'offer'; id: string; title: string; summary: string } | null = null;
  if (!quiet && !busy()) {
    if (isHome(path) && shouldOfferWelcome(progress, Date.now())) prompt = { kind: 'welcome' };
    else if (progress.welcome === 'started' && chapters) {
      const c = visibleChapters(chapters).find((ch) => ch.section && (path === ch.section || path.startsWith(`${ch.section}/`)) && !progress.chapters[ch.id] && !progress.offers.includes(ch.id));
      if (c) prompt = { kind: 'offer', id: c.id, title: c.title, summary: c.summary };
    }
  }

  return (
    <>
      {(active || finished) && (
        <Suspense fallback={null}>
          <TourLayer />
        </Suspense>
      )}
      {prompt && <PromptCard prompt={prompt} compact={compact} />}
    </>
  );
}

function PromptCard({ prompt, compact }: { prompt: { kind: 'welcome' } | { kind: 'offer'; id: string; title: string; summary: string }; compact: boolean }) {
  const navigate = useNavigate();
  const titleId = useId();
  const welcome = prompt.kind === 'welcome';
  const start = async () => {
    if (welcome) {
      const chapters = visibleChapters(await loadCourse());
      updateGuideProgress((p, now) => setWelcome(p, 'started', now));
      if (chapters[0]) void startChapter(chapters[0].id, 'resume');
    } else void startChapter(prompt.id, 'start');
  };
  const later = () => updateGuideProgress((p, now) => (welcome ? setWelcome(p, 'later', now) : declineOffer(p, prompt.id, now)));
  const never = () => updateGuideProgress((p, now) => (welcome ? setWelcome(p, 'dismissed', now) : declineOffer(p, prompt.id, now)));
  return createPortal(
    <div
      data-tour-layer=""
      data-overlay-exempt=""
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      data-testid={welcome ? 'guide-welcome' : 'guide-offer'}
      className="fixed z-[60] rounded-2xl bg-blue-700 p-4 text-white shadow-2xl ring-1 ring-blue-900/30"
      style={compact ? { left: 8, right: 8, bottom: 'calc(4.75rem + env(safe-area-inset-bottom))' } : { right: 20, bottom: 20, width: 'min(360px, calc(100vw - 40px))' }}
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-blue-700"><GraduationCap size={19} aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="text-[16px] font-semibold leading-snug">{welcome ? 'New here? Take the guided course' : `New to ${prompt.title}?`}</h2>
          <p className="mt-1 text-[14px] leading-relaxed text-blue-50">
            {welcome
              ? 'Short chapters walk you through every part of the Workspace and CRM, one highlighted button at a time. Stop whenever you like: your place is saved.'
              : `${prompt.summary} A short quick guide shows you around this section.`}
          </p>
        </div>
        <button type="button" aria-label={welcome ? 'Remind me later' : 'Not now'} onClick={later} className="-mr-1 -mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-blue-50 hover:bg-blue-600">
          <X size={17} />
        </button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => void start()} className="min-h-10 rounded-lg bg-white px-3.5 text-[14px] font-semibold text-blue-800">{welcome ? 'Start the course' : 'Show me around'}</button>
        {welcome && <button type="button" onClick={() => { updateGuideProgress((p, now) => setWelcome(p, 'started', now)); navigate('/guide'); }} className="min-h-10 rounded-lg border border-blue-300/60 px-3 text-[14px] font-medium">See all chapters</button>}
        <button type="button" onClick={later} className="min-h-10 rounded-lg px-2.5 text-[14px] font-medium text-blue-50 hover:underline">{welcome ? 'Later' : 'Not now'}</button>
        {welcome && <button type="button" onClick={never} className="min-h-10 rounded-lg px-2.5 text-[14px] font-medium text-blue-50 hover:underline">Don’t show again</button>}
      </div>
    </div>,
    document.body,
  );
}
