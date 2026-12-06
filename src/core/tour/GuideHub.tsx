import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Circle, CircleDot, GraduationCap, Play, RotateCcw, SkipForward } from 'lucide-react';
import { useDocumentTitle } from '../documentTitle';
import { useIsMobile } from '../mobile';
import { Button, Dialog, Spinner } from '../ui';
import { chapterSummary, resetAllProgress, restartChapter, type ChapterStatus } from '../../../shared/guide';
import { loadCourse, startChapter, stepsFor, useTour, visibleChapters } from './engine';
import { updateGuideProgress, useGuideProgress } from './progress';
import { PART_LABEL, type TourChapter, type TourPart } from './types';

/**
 * The course page (`/guide`): every chapter grouped by part, with a tracker
 * (not started / stopped at step n of m / skipped / completed), Start,
 * Resume and Restart per chapter, a "continue where you left off" shortcut,
 * and Reset all. Progress follows the account across devices.
 */
const STATUS_TEXT: Record<ChapterStatus, string> = { not_started: 'Not started', in_progress: 'In progress', skipped: 'Skipped', completed: 'Completed' };

function StatusIcon({ status }: { status: ChapterStatus }) {
  if (status === 'completed') return <CheckCircle2 size={18} className="text-emerald-600 dark:text-emerald-400" aria-hidden="true" />;
  if (status === 'skipped') return <SkipForward size={18} className="text-amber-600 dark:text-amber-400" aria-hidden="true" />;
  if (status === 'in_progress') return <CircleDot size={18} className="text-blue-600 dark:text-blue-400" aria-hidden="true" />;
  return <Circle size={18} className="text-neutral-400" aria-hidden="true" />;
}

export function GuideHub() {
  const { chapters } = useTour();
  const progress = useGuideProgress();
  const compact = useIsMobile();
  const [confirm, setConfirm] = useState<null | { kind: 'all' } | { kind: 'one'; chapter: TourChapter }>(null);
  useEffect(() => { void loadCourse(); }, []);
  useDocumentTitle('Guided course');

  const list = useMemo(() => (chapters ? visibleChapters(chapters) : []), [chapters]);
  const rows = useMemo(() => list.map((c) => {
    const steps = stepsFor(c, compact);
    return { c, steps: steps.length, sum: chapterSummary(progress.chapters[c.id], steps.map((s) => s.id)) };
  }), [list, compact, progress]);

  if (!chapters) return <div className="flex h-full items-center justify-center"><Spinner size={20} /></div>;

  const doneCount = rows.filter((r) => r.sum.status === 'completed').length;
  const totalSteps = rows.reduce((n, r) => n + r.steps, 0);
  const seenSteps = rows.reduce((n, r) => n + r.sum.seen, 0);
  const pct = totalSteps ? Math.round((seenSteps / totalSteps) * 100) : 0;
  const resume = rows.find((r) => r.sum.status === 'in_progress' || r.sum.status === 'skipped') ?? rows.find((r) => r.sum.status === 'not_started');
  const parts = (['workspace', 'crm', 'connections', 'admin'] as TourPart[]).filter((p) => rows.some((r) => r.c.part === p));

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-4 pb-24 pt-6 sm:px-8 sm:pt-10">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-700 text-white"><GraduationCap size={22} aria-hidden="true" /></span>
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight">Guided course</h1>
            <p className="mt-1 text-[15px] leading-relaxed text-neutral-600 dark:text-neutral-400">
              Short chapters that walk you through every part of the Workspace and CRM. Each step highlights one thing on the screen and explains it in plain words. Stop at any time: your place is saved on your account, on every device.
            </p>
          </div>
        </div>

        <section aria-label="Your progress" className="mt-6 rounded-2xl border border-neutral-200 p-4 dark:border-neutral-800">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium">{doneCount} of {rows.length} chapters completed</p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">{seenSteps} of {totalSteps} steps seen</p>
            </div>
            {resume && (
              <Button variant="primary" onClick={() => void startChapter(resume.c.id, 'resume')} data-testid="guide-continue">
                <Play size={15} aria-hidden="true" /> {resume.sum.status === 'not_started' ? `Start: ${resume.c.title}` : `Continue: ${resume.c.title}`}
              </Button>
            )}
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-neutral-100 dark:bg-neutral-800" role="progressbar" aria-label="Course progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <div className="h-full rounded-full bg-blue-600" style={{ width: `${pct}%` }} />
          </div>
        </section>

        <div className="mt-4 rounded-xl bg-neutral-50 p-3 text-[13px] leading-relaxed text-neutral-600 dark:bg-neutral-900 dark:text-neutral-400">
          <strong className="font-semibold text-neutral-800 dark:text-neutral-200">How it works:</strong> press <strong>Next</strong> (or the → key) to move on, <strong>Back</strong> (←) to go back, <strong>Skip chapter</strong> to leave it for later, and <strong>×</strong> or <kbd>Esc</kbd> to stop. Nothing you do in the course changes your work.
        </div>

        {parts.map((part) => (
          <section key={part} className="mt-8" aria-labelledby={`part-${part}`}>
            <h2 id={`part-${part}`} className="mb-3 text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">{PART_LABEL[part]}</h2>
            <ol className="flex flex-col gap-2">
              {rows.filter((r) => r.c.part === part).map(({ c, steps, sum }) => {
                const where = sum.status === 'completed' ? `All ${steps} steps` : sum.status === 'not_started' ? `${steps} steps` : `Stopped at step ${sum.resumeIndex + 1} of ${steps}`;
                return (
                  <li key={c.id} data-testid={`guide-chapter-${c.id}`} className="rounded-xl border border-neutral-200 p-3 dark:border-neutral-800">
                    <div className="flex items-start gap-3">
                      <span className="mt-0.5"><StatusIcon status={sum.status} /></span>
                      <div className="min-w-0 flex-1">
                        <h3 className="text-[15px] font-semibold leading-snug">{c.title}</h3>
                        <p className="mt-0.5 text-[13px] leading-relaxed text-neutral-600 dark:text-neutral-400">{c.summary}</p>
                        <p className="mt-1 text-[12px] text-neutral-500 dark:text-neutral-400">
                          <span className="font-medium">{STATUS_TEXT[sum.status]}</span> · {where}
                        </p>
                        {sum.status !== 'not_started' && sum.status !== 'completed' && (
                          <div className="mt-1.5 h-1.5 max-w-xs overflow-hidden rounded-full bg-neutral-100 dark:bg-neutral-800" aria-hidden="true">
                            <div className="h-full rounded-full bg-blue-600" style={{ width: `${Math.round((sum.seen / Math.max(1, steps)) * 100)}%` }} />
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap justify-end gap-2">
                      {sum.status !== 'not_started' && (
                        <Button size="sm" variant="ghost" className="min-h-10" onClick={() => setConfirm({ kind: 'one', chapter: c })}>
                          <RotateCcw size={14} aria-hidden="true" /> Restart
                        </Button>
                      )}
                      <Button size="sm" className="min-h-10 px-3.5" variant={sum.status === 'completed' ? 'secondary' : 'primary'} onClick={() => void startChapter(c.id, sum.status === 'completed' ? 'start' : 'resume')} aria-label={`${sum.status === 'not_started' ? 'Start' : sum.status === 'completed' ? 'Watch again' : 'Resume'}: ${c.title}`}>
                        <Play size={14} aria-hidden="true" /> {sum.status === 'not_started' ? 'Start' : sum.status === 'completed' ? 'Watch again' : 'Resume'}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        ))}

        <div className="mt-10 border-t border-neutral-200 pt-4 dark:border-neutral-800">
          <Button variant="ghost" size="sm" className="min-h-10" onClick={() => setConfirm({ kind: 'all' })}>
            <RotateCcw size={14} aria-hidden="true" /> Reset all course progress
          </Button>
        </div>
      </div>

      {confirm && (
        <Dialog title={confirm.kind === 'all' ? 'Reset all course progress?' : `Restart “${confirm.chapter.title}”?`} onClose={() => setConfirm(null)}>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            {confirm.kind === 'all'
              ? 'Every chapter goes back to “Not started” on all your devices. Your work in the Workspace and CRM is not touched.'
              : 'This chapter goes back to step 1 and “Not started”. Other chapters and your work are not touched.'}
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setConfirm(null)}>Cancel</Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                if (confirm.kind === 'all') updateGuideProgress((p, now) => resetAllProgress(p, now));
                else updateGuideProgress((p, now) => restartChapter(p, confirm.chapter.id, now));
                setConfirm(null);
              }}
            >
              {confirm.kind === 'all' ? 'Reset everything' : 'Restart chapter'}
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

export default GuideHub;
