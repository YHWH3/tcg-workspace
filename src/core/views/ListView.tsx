import {useWorkspaceLocale} from '../workspaceLocale';
/** ListView — compact rows with property chips; groups when groupBy set. */
import { useMemo } from 'react';
import { useNavigate } from 'react-router';
import { useIsMobile } from '../mobile';
import { authStore } from '../auth';
import { useStore } from '../store';
import { mutate } from '../sync/engine';
import { EmptyState } from '../ui';
import { Avatar } from '../ui';
import { resolveUser, useUsers } from '../users';
import { cn, formatDate, todayISO } from '../utils';
import { applyView, defaultVisibleKeys, groupKeyLabel, isRecordsDb, recordTitle, stagesOf, viewCtx, type ViewRow } from '../records';
import { columnIdFor, lastColumnId, PRIORITIES, useTasks, type BoardRow, type TaskRow } from '../../modules/boards/api';
import { CellValue, subProgress } from './cells';
import { dependencyEdges, isBlocked, useLinks } from '../links';
import { CheckSquare } from 'lucide-react';
import { useTokenResolver } from '../resolveMentions';
import { renderPlain } from '../mentions';
import { BulkRowCheckbox, useBulkSelection } from './bulk';

/** "Today" reads faster than a date when deciding what to do next. */
function dueLabel(iso: string): string {
  const today = todayISO();
  if (iso === today) return 'Today';
  const next = new Date(today + 'T00:00:00Z');
  next.setUTCDate(next.getUTCDate() + 1);
  return iso === next.toISOString().slice(0, 10) ? 'Tomorrow' : formatDate(iso);
}

/** Drawn at the end of every row already, so never repeated as a chip. */
const ROW_END_KEYS = new Set(['title', 'dueDate', 'priority', 'assigneeId']);

export function ListView({ board, view, records, embedded }: { board: BoardRow; view: ViewRow; records: TaskRow[]; /** On a page: no outer margins or box. */ embedded?: boolean }) {
  const tasks = useTasks();
  const links = useLinks();
  const navigate = useNavigate();
  const users = useUsers();
  const meUser = useStore(authStore).user;
  const meId = meUser?.id;
  const resolve = useTokenResolver();
  const mobile = useIsMobile();
  const cfg = view.config ?? {};
  const visible = (cfg.visible?.length ? cfg.visible : defaultVisibleKeys(board)).filter((k) => !ROW_END_KEYS.has(k));
  const selection = useBulkSelection();

  const locale=useWorkspaceLocale();
  const ctx = useMemo(() => viewCtx(board, tasks, links, meId, todayISO()), [meId, board, links, tasks,locale.today,locale.settings?.timeZone]);

  const { rows, groups } = useMemo(() => applyView(records, cfg, ctx), [records, cfg, ctx]);
  const edges = dependencyEdges(links);
  const done = (id: string) => {
    const t = tasks.find((x) => x.id === id);
    return t ? columnIdFor(t, board) === lastColumnId(board) && stagesOf(board).length > 0 : false;
  };

  const renderRows = (list: TaskRow[]) => {
    const cells = mobile ? [] : visible.slice(0, 4);
    const info = list.map((r) => ({
      r,
      kids: subProgress(r, tasks, board),
      assignee: resolveUser(r.assigneeId ? String(r.assigneeId) : null, users, meUser),
      prio: PRIORITIES.find((p) => p.id === r.priority && p.id !== 'none'),
      isDone: done(r.id),
    }));
    // One shared grid: every row's tags, priority and date start at the same
    // place. Columns no row uses are left out so they add no gap.
    const show = {
      check: stagesOf(board).length > 0,
      kids: info.some((x) => x.kids.total > 0),
      prio: !mobile && info.some((x) => x.prio),
      due: info.some((x) => x.r.dueDate),
      who: info.some((x) => x.assignee),
    };
    const tracks = [show.check && 'auto', 'minmax(0,1fr)', ...cells.map(() => 'auto'), show.kids && 'auto', show.prio && 'auto', show.due && 'auto', show.who && 'auto'].filter(Boolean) as string[];
    return (
      <div
        className={cn('grid', embedded ? 'border-t border-neutral-200/70 dark:border-neutral-800' : 'overflow-hidden rounded-xl border border-neutral-200/70 dark:border-neutral-800')}
        style={{ gridTemplateColumns: `auto ${tracks.join(' ')}` }}
      >
        {info.map(({ r, kids, assignee, prio, isDone }) => {
          const blocked = isBlocked(r.id, edges, done);
          const overdue = r.dueDate && String(r.dueDate) < todayISO() && !isDone;
          return (
            <div
              key={r.id}
              className={cn('col-span-full grid grid-cols-subgrid items-center border-b border-neutral-100 dark:border-neutral-800', !embedded && 'last:border-0')}
              onPointerDown={() => selection?.startLongPress(r.id)}
              onPointerUp={selection?.cancelLongPress}
              onPointerCancel={selection?.cancelLongPress}
            >
              <span className="flex pe-1.5 ps-1">
                <BulkRowCheckbox id={r.id} label={`Select ${recordTitle(r) || 'record'}`} />
              </span>
              <button
                onClick={() => navigate(`/boards/${board.id}/views/${view.id}/records/${r.id}`)}
                className={cn('col-span-full col-start-2 grid grid-cols-subgrid items-center gap-x-3 rounded-md text-left text-sm transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-900', embedded ? 'px-1 py-1.5' : 'px-3 py-2.5')}
                style={{ minHeight: 44 }}
              >
                {show.check && (
                  <span
                    role="checkbox"
                    aria-checked={isDone}
                    aria-label="Mark done"
                    className={cn('flex shrink-0 items-center justify-center rounded border transition-colors', isDone ? 'border-blue-500 bg-blue-500 text-white' : 'border-neutral-300 hover:border-neutral-400 dark:border-neutral-600')}
                    style={{ width: 18, height: 18 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      void mutate('tasks', r.id, { status: isDone ? stagesOf(board)[0].id : lastColumnId(board) });
                    }}
                  >
                    {isDone && (
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5">
                        <path d="M20 6 9 17l-5-5" />
                      </svg>
                    )}
                  </span>
                )}
                <span className={cn('min-w-0', embedded ? 'line-clamp-2 break-words' : 'truncate', isDone && 'text-neutral-400 line-through')}>
                  {renderPlain(recordTitle(r), resolve)}
                  {blocked && <span className="ml-1.5 rounded bg-red-50 px-1 py-0.5 text-[10px] font-medium text-red-500 dark:bg-red-950/40">blocked</span>}
                </span>
                {cells.map((k) => (
                  <span key={k} className="flex min-w-0 items-center">
                    <CellValue board={board} rec={r} keyName={k} />
                  </span>
                ))}
                {show.kids && <span className="text-xs tabular-nums text-neutral-500">{kids.total > 0 ? `${kids.done}/${kids.total}` : ''}</span>}
                {show.prio && <span className={cn('text-xs', prio?.cls)}>{prio?.label ?? ''}</span>}
                {show.due && (
                  <span className={cn('min-w-[4.5rem] text-right text-xs tabular-nums', overdue ? 'font-medium text-red-600 dark:text-red-400' : 'text-neutral-500 dark:text-neutral-400')}>
                    {r.dueDate ? dueLabel(String(r.dueDate)) : ''}
                  </span>
                )}
                {show.who && <span className="flex w-[18px]">{assignee && <Avatar name={assignee.name} color={assignee.color} size={18} />}</span>}
              </button>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className={cn(!embedded && 'mx-auto max-w-3xl px-4 py-4')}>
      {groups
        ? groups.map((g) => (
            <div key={g.key} className="mb-4">
              <div className="mb-1 px-2 text-xs font-semibold text-neutral-500 dark:text-neutral-400">
                {cfg.groupBy ? groupKeyLabel(board, cfg.groupBy, g.key) : ''} <span className="font-normal text-neutral-400">{g.rows.length}</span>
              </div>
              {renderRows(g.rows)}
            </div>
          ))
        : renderRows(rows)}
      {rows.length === 0 && <EmptyState icon={CheckSquare} title={isRecordsDb(board) ? 'No records' : 'No tasks'} />}
    </div>
  );
}
