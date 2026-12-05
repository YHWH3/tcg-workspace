import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router';
import { ArrowLeft, ArrowRight, Check, Pause, X } from 'lucide-react';
import { useIsMobile } from '../mobile';
import { chapterSummary } from '../../../shared/guide';
import { dismissFinished, finishChapter, goToStep, leaveTour, markSeen, nextChapterAfter, pauseTour, startChapter, stepsFor, useTour } from './engine';
import { useGuideProgress } from './progress';
import { findTarget, resolveRoute, waitForTarget } from './resolve';
import { closeTourSurface, openTourSurface } from './surfaces';
import type { TourStep, TourSurface } from './types';

/**
 * The guided-course overlay: a dimmed backdrop with a cut-out around the
 * highlighted control, a ring that survives forced-colours mode, and a blue
 * step card (dialog, non-modal) with Back / Next / Skip chapter / Exit.
 *
 * Layer rules: mounted on <body> with `data-tour-layer data-overlay-exempt`
 * so an open Sheet/Dialog (the phone menu, the CRM "More" sheet) never makes
 * it inert or steals its Tab/Escape keys (src/core/ui.tsx). The backdrop
 * blocks pointer input so a stray tap cannot navigate away mid-step; the
 * keyboard is never trapped (Escape exits, Tab still reaches the page).
 * The tour never writes workspace data.
 */

const WAIT_MS = 4500;
const PAD = 6;

function renderBody(text: string): ReactNode[] {
  // `**label**` → <strong>; everything else is plain text (no HTML injection).
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={i} className="font-semibold text-white">{part.slice(2, -2)}</strong> : <span key={i}>{part}</span>,
  );
}

const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

type Rect = { left: number; top: number; width: number; height: number };

function useViewport() {
  const [vp, setVp] = useState(() => ({ w: window.innerWidth, h: window.visualViewport?.height ?? window.innerHeight, oy: window.visualViewport?.offsetTop ?? 0 }));
  useEffect(() => {
    const on = () => setVp({ w: window.innerWidth, h: window.visualViewport?.height ?? window.innerHeight, oy: window.visualViewport?.offsetTop ?? 0 });
    window.addEventListener('resize', on);
    window.visualViewport?.addEventListener('resize', on);
    window.visualViewport?.addEventListener('scroll', on);
    return () => {
      window.removeEventListener('resize', on);
      window.visualViewport?.removeEventListener('resize', on);
      window.visualViewport?.removeEventListener('scroll', on);
    };
  }, []);
  return vp;
}

export default function TourLayer() {
  const { active, chapters, finished } = useTour();
  const compact = useIsMobile();
  const progress = useGuideProgress();
  const navigate = useNavigate();
  const location = useLocation();
  const vp = useViewport();

  const chapter = active && chapters ? chapters.find((c) => c.id === active.chapterId) : undefined;
  const steps = useMemo(() => (chapter ? stepsFor(chapter, compact) : []), [chapter, compact]);
  // Layout changed (rotation/resize) and the current step is layout-only: move to the nearest step that exists here.
  const index = useMemo(() => {
    if (!active || !chapter) return -1;
    const i = steps.findIndex((s) => s.id === active.stepId);
    if (i >= 0) return i;
    const all = chapter.steps.map((s) => s.id);
    const pos = all.indexOf(active.stepId);
    const after = steps.findIndex((s) => all.indexOf(s.id) > pos);
    return after >= 0 ? after : steps.length - 1;
  }, [active, chapter, steps]);
  const step: TourStep | undefined = index >= 0 ? steps[index] : undefined;

  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [phase, setPhase] = useState<'idle' | 'routing' | 'waiting' | 'shown' | 'missing'>('idle');
  const [rect, setRect] = useState<Rect | null>(null);
  const settleUntil = useRef(0);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const openSurface = useRef<TourSurface | null>(null);

  // Remember where focus was when the tour started; give it back at the end.
  useEffect(() => {
    if (active && !restoreFocus.current) restoreFocus.current = document.activeElement as HTMLElement | null;
    if (!active && restoreFocus.current) {
      const el = restoreFocus.current;
      restoreFocus.current = null;
      if (el.isConnected) el.focus({ preventScroll: true });
    }
  }, [active]);

  // Close whatever surface we opened when the tour ends or unmounts.
  useEffect(() => () => { if (openSurface.current) closeTourSurface(openSurface.current); openSurface.current = null; }, []);
  useEffect(() => { if (!active && openSurface.current) { closeTourSurface(openSurface.current); openSurface.current = null; } }, [active]);

  // Run a step: route → surface → wait for target → scroll → show.
  useEffect(() => {
    if (!step || !chapter || active?.paused) return;
    const ctrl = new AbortController();
    setTarget(null);
    setRect(null);
    setPhase('routing');
    void (async () => {
      if (step.route) {
        const path = await resolveRoute(step.route);
        if (ctrl.signal.aborted) return;
        if (path) {
          routedTo.current = path.split(/[?#]/)[0];
          const here = location.pathname + location.search;
          if (here !== path) {
            settleUntil.current = Date.now() + 2500;
            navigate(path);
          }
        } else {
          setPhase('missing');
          markSeen(chapter.id, step.id);
          return;
        }
      }
      const want = (compact ? step.compactOpen ?? step.open : step.open) ?? null;
      if (openSurface.current && openSurface.current !== want) closeTourSurface(openSurface.current);
      openSurface.current = null;
      if (want && openTourSurface(want)) openSurface.current = want;
      const sel = compact && step.compactTarget !== undefined ? step.compactTarget : step.target;
      if (!sel) { setPhase('shown'); markSeen(chapter.id, step.id); return; }
      setPhase('waiting');
      const el = await waitForTarget(sel, WAIT_MS, ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (!el) { setPhase('missing'); markSeen(chapter.id, step.id); return; }
      const r = el.getBoundingClientRect();
      const fully = r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight && r.right <= window.innerWidth;
      if (!fully) el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
      setTarget(el);
      setPhase('shown');
      markSeen(chapter.id, step.id);
    })();
    return () => ctrl.abort();
    // location is read once per step on purpose (navigation is ours)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step?.id, chapter?.id, compact, active?.paused]);

  // The reader navigated somewhere else themselves (Back button, keyboard): pause instead of fighting them.
  // While a step is still arriving (routing, lazy app load, redirects such as
  // /crm/settings → /crm/settings/access), path changes are part of getting
  // there, however slow the connection; only a settled step can be "left".
  const lastPath = useRef(location.pathname);
  const routedTo = useRef<string | null>(null);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  useEffect(() => {
    if (location.pathname === lastPath.current) return;
    lastPath.current = location.pathname;
    const arriving = phaseRef.current === 'routing' || phaseRef.current === 'waiting' || phaseRef.current === 'idle';
    // A redirect inside where the step sent the reader is still "there".
    const within = !!routedTo.current && routedTo.current !== '/' && location.pathname.startsWith(`${routedTo.current}/`);
    if (active && !active.paused && !arriving && !within && Date.now() > settleUntil.current) pauseTour(true);
  }, [location.pathname, active]);

  // Follow the target through scrolling (window or nested panels), resizes and late layout shifts.
  useLayoutEffect(() => {
    if (!target) return;
    let raf = 0;
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (!target.isConnected) {
          // Re-resolve (e.g. the list re-rendered); fall back to "missing" if it is gone.
          const sel = step && (compact && step.compactTarget !== undefined ? step.compactTarget : step.target);
          const again = findTarget(sel ?? null);
          if (again) setTarget(again);
          else { setTarget(null); setPhase('missing'); }
          return;
        }
        const r = target.getBoundingClientRect();
        setRect((prev) => (prev && Math.abs(prev.left - r.left) < 0.5 && Math.abs(prev.top - r.top) < 0.5 && Math.abs(prev.width - r.width) < 0.5 && Math.abs(prev.height - r.height) < 0.5 ? prev : { left: r.left, top: r.top, width: r.width, height: r.height }));
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(target);
    ro.observe(document.body);
    window.addEventListener('scroll', measure, true);
    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    const poll = setInterval(measure, 400);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('scroll', measure, true);
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
      clearInterval(poll);
    };
  }, [target, step, compact]);

  const next = useCallback(() => {
    if (!step) return;
    if (index >= steps.length - 1) finishChapter();
    else goToStep(steps[index + 1].id);
  }, [index, step, steps]);
  const back = useCallback(() => { if (index > 0) goToStep(steps[index - 1].id); }, [index, steps]);

  // Keys: Escape exits (keeping the place); ←/→ step when focus is in the card. Nothing else is captured.
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active && !finished) return;
    const onKey = (e: KeyboardEvent) => {
      const inCard = !!cardRef.current && cardRef.current.contains(e.target as Node);
      if (e.key === 'Escape') {
        if (!inCard && document.querySelector('[aria-modal="true"]')) return; // let the page's own dialog close first
        e.preventDefault();
        e.stopPropagation();
        if (finished && !active) dismissFinished();
        else leaveTour('exit');
        return;
      }
      if (!inCard || !active || active.paused) return;
      if (e.key === 'ArrowRight') { e.preventDefault(); next(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); back(); }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [active, finished, next, back]);

  // Move focus into the card whenever a new step is ready.
  const primaryRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (phase !== 'shown' && phase !== 'missing') return;
    primaryRef.current?.focus({ preventScroll: true });
    // Some screens focus their own field as they open (a record's title). Take
    // focus back once, unless the reader has started doing something themselves.
    let touched = false;
    const mark = () => { touched = true; };
    window.addEventListener('pointerdown', mark, true);
    window.addEventListener('keydown', mark, true);
    // Also covers a menu sheet closing as the step changes: it hands focus back to its own button.
    const reclaim = () => {
      const card = primaryRef.current?.closest('[data-testid="tour-card"]');
      if (!touched && card && !card.contains(document.activeElement)) primaryRef.current?.focus({ preventScroll: true });
    };
    const onFocusIn = (e: FocusEvent) => { if (!(e.target as Element | null)?.closest?.('[data-tour-layer]')) setTimeout(reclaim, 0); };
    document.addEventListener('focusin', onFocusIn, true);
    const t = setTimeout(reclaim, 450);
    const stop = setTimeout(() => document.removeEventListener('focusin', onFocusIn, true), 1500);
    return () => {
      clearTimeout(t); clearTimeout(stop);
      document.removeEventListener('focusin', onFocusIn, true);
      window.removeEventListener('pointerdown', mark, true); window.removeEventListener('keydown', mark, true);
    };
  }, [phase, step?.id]);

  const titleId = useId();
  const bodyId = useId();

  if (finished && !active) return <FinishedCard chapterId={finished} compact={compact} cardRef={cardRef} />;
  if (!active || !chapter || !step) return null;

  if (active.paused) {
    return createPortal(
      <div data-tour-layer="" data-overlay-exempt="" className="pointer-events-none fixed inset-x-0 z-[90] flex justify-center px-3" style={{ bottom: compact ? 'calc(4.75rem + env(safe-area-inset-bottom))' : '1.25rem' }}>
        <div ref={cardRef} role="region" aria-label="Guide paused" className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-2xl bg-blue-700 px-3 py-2 text-sm text-white shadow-xl">
          <Pause size={15} aria-hidden="true" />
          <span>Guide paused: {chapter.title}</span>
          <button type="button" className="min-h-10 rounded-lg bg-white px-3 font-semibold text-blue-800" onClick={() => pauseTour(false)}>Resume</button>
          <button type="button" className="min-h-10 rounded-lg px-3 font-medium text-white underline-offset-2 hover:underline" onClick={() => leaveTour('exit')}>Exit guide</button>
        </div>
      </div>,
      document.body,
    );
  }

  const shown = phase === 'shown' && rect;
  const hole = shown ? { x: rect.left - PAD, y: rect.top - PAD, w: rect.width + PAD * 2, h: rect.height + PAD * 2 } : null;
  const summary = chapterSummary(progress.chapters[chapter.id], steps.map((s) => s.id));
  const pct = Math.round(((index + 1) / steps.length) * 100);
  const missingText = phase === 'missing'
    ? step.missing ?? (step.route ? 'This part isn’t available on your account yet. It will appear here once there is something to show.' : 'This part isn’t on your screen right now. It may appear once there is data here, or on a larger screen.')
    : null;

  return createPortal(
    <div data-tour-layer="" data-overlay-exempt="">
      <style>{`@keyframes tour-pulse{0%,100%{box-shadow:0 0 0 0 rgba(37,99,235,.55)}50%{box-shadow:0 0 0 8px rgba(37,99,235,0)}}@media (prefers-reduced-motion:reduce){.tour-ring{animation:none!important}.tour-card{transition:none!important}}`}</style>
      {/* Backdrop with a cut-out; blocks pointer input, never keyboard. */}
      <svg aria-hidden="true" className="fixed left-0 top-0 z-[88]" width={vp.w} height={window.innerHeight} style={{ pointerEvents: 'auto' }} onMouseDown={(e) => e.preventDefault()}>
        <defs>
          <mask id="tour-hole">
            <rect width="100%" height="100%" fill="white" />
            {hole && <rect x={hole.x} y={hole.y} width={hole.w} height={hole.h} rx={10} fill="black" />}
          </mask>
        </defs>
        <rect width="100%" height="100%" fill="rgba(10,15,30,0.55)" mask="url(#tour-hole)" />
      </svg>
      {hole && (
        <div
          aria-hidden="true"
          className="tour-ring pointer-events-none fixed z-[89] rounded-[10px]"
          style={{ left: hole.x, top: hole.y, width: hole.w, height: hole.h, outline: '3px solid #2563eb', outlineOffset: 0, animation: reducedMotion() ? 'none' : 'tour-pulse 1.8s ease-in-out infinite' }}
        />
      )}
      {hole && <PointerArrow hole={hole} cardRef={cardRef} />}
      <StepCard
        cardRef={cardRef}
        primaryRef={primaryRef}
        compact={compact}
        rect={shown ? rect : null}
        vp={vp}
        titleId={titleId}
        bodyId={bodyId}
        chapterTitle={chapter.title}
        index={index}
        total={steps.length}
        pct={pct}
        step={step}
        missingText={missingText}
        phase={phase}
        waiting={phase === 'routing' || phase === 'waiting'}
        seenBefore={summary.status === 'completed'}
        onBack={index > 0 ? back : undefined}
        onNext={next}
        isLast={index === steps.length - 1}
        onSkip={() => leaveTour('skip')}
        onExit={() => leaveTour('exit')}
      />
      <div className="sr-only" aria-live="polite">{phase === 'shown' || phase === 'missing' ? `${chapter.title}. Step ${index + 1} of ${steps.length}: ${step.title}` : ''}</div>
    </div>,
    document.body,
  );
}

function placeCard(compact: boolean, rect: Rect | null, card: { w: number; h: number }, vp: { w: number; h: number; oy: number }): React.CSSProperties {
  const m = 12;
  if (compact) {
    // Bottom sheet; flip to the top when the highlighted control is in the lower part of the screen (e.g. the tab bar).
    const lower = rect ? rect.top + rect.height / 2 > vp.h * 0.5 : false;
    return lower
      ? { left: 8, right: 8, top: `calc(${vp.oy + 8}px + env(safe-area-inset-top))` }
      : { left: 8, right: 8, bottom: `calc(8px + env(safe-area-inset-bottom))` };
  }
  if (!rect) return { left: Math.max(m, (vp.w - card.w) / 2), top: Math.max(m, vp.oy + (vp.h - card.h) / 2) };
  const space = { right: vp.w - (rect.left + rect.width), left: rect.left, below: vp.h - (rect.top + rect.height), above: rect.top };
  const clampX = (x: number) => Math.max(m, Math.min(x, vp.w - card.w - m));
  const clampY = (y: number) => Math.max(m + vp.oy, Math.min(y, vp.oy + vp.h - card.h - m));
  // Leave room between card and feature for the pointer arrow.
  const g = m + PAD + 36;
  if (space.right >= card.w + g + m) return { left: rect.left + rect.width + g, top: clampY(rect.top + rect.height / 2 - card.h / 2) };
  if (space.below >= card.h + g + m) return { left: clampX(rect.left + rect.width / 2 - card.w / 2), top: rect.top + rect.height + g };
  if (space.above >= card.h + g + m) return { left: clampX(rect.left + rect.width / 2 - card.w / 2), top: rect.top - card.h - g };
  if (space.left >= card.w + g + m) return { left: rect.left - card.w - g, top: clampY(rect.top + rect.height / 2 - card.h / 2) };
  // Large target (a whole panel): sit in the corner with the most room.
  // Anchored to the edges, so it stays on screen whatever height the text gives the card.
  return { right: m, bottom: m };
}

type Box = { x: number; y: number; w: number; h: number };
const nearest = (b: Box, px: number, py: number) => ({ x: Math.max(b.x, Math.min(px, b.x + b.w)), y: Math.max(b.y, Math.min(py, b.y + b.h)) });

/**
 * An arrow from the card's nearest edge to the highlighted feature, so the
 * card visibly points at what it is describing in every placement (beside,
 * corner, phone sheet). Re-measured every frame while shown, because the card
 * slides and the target follows scrolling. Decorative: the card text and the
 * ring carry the meaning for assistive technology and forced colours.
 */
function PointerArrow({ hole, cardRef }: { hole: Box; cardRef: React.RefObject<HTMLDivElement | null> }) {
  const [line, setLine] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const holeRef = useRef(hole);
  holeRef.current = hole;
  useEffect(() => {
    let raf = 0;
    let last = '';
    const tick = () => {
      const el = cardRef.current;
      if (el) {
        const r = el.getBoundingClientRect();
        const card: Box = { x: r.left, y: r.top, w: r.width, h: r.height };
        const t = holeRef.current;
        const tc = { x: t.x + t.w / 2, y: t.y + t.h / 2 };
        const start = nearest(card, tc.x, tc.y);
        const gap = 6; // stop just outside the ring
        const end = nearest({ x: t.x - gap, y: t.y - gap, w: t.w + gap * 2, h: t.h + gap * 2 }, start.x, start.y);
        const overlap = start.x === tc.x && start.y === tc.y; // card sits over the target centre
        const next = overlap || Math.hypot(end.x - start.x, end.y - start.y) < 18 ? null : { x1: start.x, y1: start.y, x2: end.x, y2: end.y };
        const key = next ? `${Math.round(next.x1)},${Math.round(next.y1)},${Math.round(next.x2)},${Math.round(next.y2)}` : '';
        if (key !== last) { last = key; setLine(next); }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [cardRef]);
  if (!line) return null;
  return (
    <svg aria-hidden="true" data-tour-arrow="" className="pointer-events-none fixed inset-0 z-[90] h-full w-full" style={{ forcedColorAdjust: 'auto' }}>
      <defs>
        <marker id="tour-arrowhead" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill="#1d4ed8" stroke="white" strokeWidth="1.2" />
        </marker>
      </defs>
      {/* White under-stroke keeps the arrow visible on dark and light pages alike. */}
      <line x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} stroke="white" strokeWidth="6" strokeLinecap="round" opacity="0.9" />
      <line x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} stroke="#1d4ed8" strokeWidth="3" strokeLinecap="round" markerEnd="url(#tour-arrowhead)" />
      <circle cx={line.x1} cy={line.y1} r="4" fill="#1d4ed8" stroke="white" strokeWidth="1.5" />
    </svg>
  );
}

function StepCard(p: {
  cardRef: React.RefObject<HTMLDivElement | null>;
  primaryRef: React.RefObject<HTMLButtonElement | null>;
  compact: boolean; rect: Rect | null; vp: { w: number; h: number; oy: number };
  titleId: string; bodyId: string; chapterTitle: string; index: number; total: number; pct: number;
  step: TourStep; missingText: string | null; phase: string; waiting: boolean; seenBefore: boolean; isLast: boolean;
  onBack?: () => void; onNext: () => void; onSkip: () => void; onExit: () => void;
}) {
  const [size, setSize] = useState({ w: 380, h: 260 });
  useLayoutEffect(() => {
    const el = p.cardRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.offsetWidth, h: el.offsetHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [p.cardRef]);
  const style = placeCard(p.compact, p.rect, size, p.vp);
  return (
    <div
      ref={p.cardRef}
      role="dialog"
      aria-modal="false"
      aria-labelledby={p.titleId}
      aria-describedby={p.bodyId}
      data-testid="tour-card"
      data-phase={p.phase}
      data-step={p.step.id}
      className="tour-card fixed z-[91] flex flex-col overflow-hidden rounded-2xl bg-blue-700 text-white shadow-2xl ring-1 ring-blue-900/40 outline-none"
      style={{ ...style, width: p.compact ? undefined : 'min(400px, calc(100vw - 24px))', maxHeight: p.compact ? 'min(62vh, 30rem)' : 'min(75vh, 34rem)', transition: reducedMotion() ? undefined : 'left .18s ease, top .18s ease' }}
    >
      <div className="flex items-start gap-2 px-4 pb-1 pt-3">
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-medium uppercase tracking-wide text-blue-100">{p.chapterTitle}</p>
          <p className="text-[12px] text-blue-100">Step {p.index + 1} of {p.total}{p.seenBefore ? ' · chapter completed before' : ''}</p>
        </div>
        <button type="button" aria-label="Exit guide (your place is saved)" title="Exit guide (your place is saved)" onClick={p.onExit} className="-mr-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-blue-50 hover:bg-blue-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">
          <X size={18} />
        </button>
      </div>
      <div className="mx-4 h-1.5 overflow-hidden rounded-full bg-blue-900/50" role="progressbar" aria-label="Chapter progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p.pct}>
        <div className="h-full rounded-full bg-white" style={{ width: `${p.pct}%` }} />
      </div>
      <div className="min-h-0 overflow-y-auto px-4 pb-2 pt-3">
        <h2 id={p.titleId} className="text-[17px] font-semibold leading-snug">{p.step.title}</h2>
        <div id={p.bodyId} className="mt-1.5 space-y-2 text-[15px] leading-relaxed text-blue-50">
          {p.waiting ? <p aria-busy="true">Finding it on your screen…</p> : <p>{renderBody(p.step.body)}</p>}
          {p.missingText && <p className="rounded-lg bg-blue-800/70 px-3 py-2 text-[14px] text-blue-50">{p.missingText}</p>}
          {p.step.tcg && !p.waiting && (
            <p className="rounded-lg bg-white/10 px-3 py-2 text-[14px]"><span className="font-semibold text-white">At The Common Ground: </span>{renderBody(p.step.tcg)}</p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-blue-600/70 px-3 py-2.5">
        <button type="button" onClick={p.onSkip} className="min-h-10 rounded-lg px-2.5 text-[14px] font-medium text-blue-50 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">Skip chapter</button>
        <div className="ml-auto flex items-center gap-2">
          {p.onBack && (
            <button type="button" onClick={p.onBack} className="flex min-h-10 items-center gap-1 rounded-lg border border-blue-300/60 px-3 text-[14px] font-medium hover:bg-blue-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">
              <ArrowLeft size={15} aria-hidden="true" /> Back
            </button>
          )}
          <button ref={p.primaryRef} type="button" onClick={p.onNext} data-testid="tour-next" className="flex min-h-10 items-center gap-1 rounded-lg bg-white px-4 text-[14px] font-semibold text-blue-800 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
            {p.isLast ? <><Check size={15} aria-hidden="true" /> Finish chapter</> : <>Next <ArrowRight size={15} aria-hidden="true" /></>}
          </button>
        </div>
      </div>
    </div>
  );
}

function FinishedCard({ chapterId, compact, cardRef }: { chapterId: string; compact: boolean; cardRef: React.RefObject<HTMLDivElement | null> }) {
  const navigate = useNavigate();
  const { chapters } = useTour();
  const done = chapters?.find((c) => c.id === chapterId);
  const next = nextChapterAfter(chapterId);
  const titleId = useId();
  const firstRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { firstRef.current?.focus({ preventScroll: true }); }, []);
  return createPortal(
    <div data-tour-layer="" data-overlay-exempt="" className="fixed inset-0 z-[90] flex items-end justify-center bg-black/40 p-3 sm:items-center">
      <div ref={cardRef} role="dialog" aria-modal="false" aria-labelledby={titleId} data-testid="tour-finished" className={`w-full ${compact ? '' : 'max-w-sm'} rounded-2xl bg-blue-700 p-5 text-white shadow-2xl`}>
        <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-white text-blue-700"><Check size={22} aria-hidden="true" /></div>
        <h2 id={titleId} className="text-lg font-semibold">Chapter complete</h2>
        <p className="mt-1 text-[15px] text-blue-50">You finished “{done?.title}”. Your progress is saved on this account, on every device.</p>
        <div className="mt-4 flex flex-col gap-2">
          {next && (
            <button ref={firstRef} type="button" className="min-h-11 rounded-lg bg-white px-4 text-left font-semibold text-blue-800" onClick={() => { dismissFinished(); void startChapter(next.id, 'resume'); }}>
              Next chapter: {next.title}
            </button>
          )}
          <button ref={next ? undefined : firstRef} type="button" className="min-h-11 rounded-lg border border-blue-300/60 px-4 text-left font-medium" onClick={() => { dismissFinished(); navigate('/guide'); }}>
            See all chapters and your progress
          </button>
          <button type="button" className="min-h-11 rounded-lg px-4 text-left font-medium text-blue-50 hover:underline" onClick={() => dismissFinished()}>
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
