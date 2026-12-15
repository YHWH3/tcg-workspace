import {useWorkspaceLocale} from '../../core/workspaceLocale';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarDays, FileText, MessageSquare, MoveRight } from 'lucide-react';
import { authStore } from '../../core/auth';
import { db } from '../../core/db';
import { useAttachments, type FileRow } from '../../core/files';
import { AudioChip, FileImage } from '../../core/fileui';
import { Avatar, IconButton, Menu, Popover } from '../../core/ui';
import { resolveUser, useUsers } from '../../core/users';
import { cn, formatDate, todayISO } from '../../core/utils';
import { isDone, setTaskField, taskBoardId, type BoardRow, type TaskRow } from './api';
import { noteGatedMove } from './GateMove';
import { columnsOf } from './model';
import { FieldChips } from './FieldValue';

export function TaskCard({ task, board, overlay, hasMenu }: { task: TaskRow; board: BoardRow | undefined; overlay?: boolean; hasMenu?: boolean }) {
  useWorkspaceLocale();
  const navigate = useNavigate();
  const users = useUsers();
  const me = authStore.get().user;
  const files = useAttachments(task.id);
  const commentCount = useLiveQuery(() => db.comments.where('targetId').equals(task.id).filter((c) => !c.deleted).count(), [task.id], 0) ?? 0;

  const images = files.filter((f) => f.kind === 'image');
  const audios = files.filter((f) => f.kind === 'audio');
  const coverId = task.coverFileId ?? images[0]?.id;
  const cover = coverId ? files.find((f) => f.id === coverId) : undefined;
  const assignee = resolveUser(task.assigneeId ?? null, users, me);
  const overdue = task.dueDate && String(task.dueDate) < todayISO() && !isDone(task, board);
  const open = () => navigate(`/boards/${taskBoardId(task)}/tasks/${task.id}`);

  return (
    <div
      data-tour="record-card"
      onClick={open}
      className={cn(
        'group cursor-pointer overflow-hidden rounded-xl border border-neutral-200/80 bg-white shadow-sm transition-shadow hover:shadow-md dark:border-neutral-800 dark:bg-neutral-900',
        overlay && 'rotate-1 shadow-xl',
      )}
      data-task-card={task.id}
    >
      {cover && (
        <div className="aspect-[4/3] w-full overflow-hidden bg-neutral-100 dark:bg-neutral-800">
          <FileImage fileId={cover.id} thumbId={cover.thumbId} className="h-full w-full" alt={String(task.title ?? '')} />
        </div>
      )}
      <div className="px-2.5 pb-2 pt-2">
        <button type="button" className={cn('block w-full break-words text-left text-[13px] font-medium leading-5 [overflow-wrap:anywhere]', hasMenu && 'min-h-8 pe-10', isDone(task, board) && 'text-neutral-600 line-through dark:text-neutral-400')}>{String(task.title ?? '') || 'Untitled task'}</button>
        <CardFooter audios={audios} fileCount={files.length} commentCount={commentCount} assignee={assignee} dueDate={task.dueDate} overdue={!!overdue} fieldChips={<FieldChips board={board} task={task} />} dateChips={<FieldChips dates board={board} task={task} />} task={task} board={board} hasMenu={hasMenu} />
      </div>
    </div>
  );
}

function CardFooter({ audios, fileCount, commentCount, assignee, dueDate, overdue, fieldChips, dateChips, task, board, hasMenu }: { dateChips?: ReactNode; audios: FileRow[]; fileCount: number; commentCount: number; assignee: { name: string; color?: string } | undefined; dueDate?: string | null; overdue: boolean; fieldChips?: ReactNode; task: TaskRow; board: BoardRow | undefined; hasMenu?: boolean }) {
  const extras: ReactNode[] = [fieldChips];
  for (const a of audios.slice(0, 1)) extras.push(<AudioChip key={a.id} file={a} />);
  if (fileCount > audios.length) extras.push(<Chip key="files" icon={<FileText size={10} />} label={String(fileCount - audios.length)} />);
  if (commentCount > 0) extras.push(<Chip key="comments" icon={<MessageSquare size={10} />} label={String(commentCount)} />);
  const dates: ReactNode[] = [dateChips];
  if (dueDate) dates.push(<span key="due" className={cn('inline-flex shrink-0 items-center gap-1 text-xs tabular-nums', overdue ? 'font-medium text-red-600 dark:text-red-400' : 'text-neutral-500 dark:text-neutral-400')}><CalendarDays size={11} />{formatDate(String(dueDate))}</span>);
  if (extras.length === 0 && !dueDate && !dateChips && !assignee) return null;
  return (
    <div className="mt-1.5 flex items-center gap-1.5">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
        {extras}
        <span className="ms-auto flex shrink-0 items-center gap-2">{dates}</span>
      </div>
      {board && !hasMenu && <MoveToStage task={task} board={board} />}
      {assignee && <Avatar name={assignee.name} color={assignee.color} size={18} />}
    </div>
  );
}

/** 'Move to…' stage selector — touch/keyboard alternative to drag-and-drop (§11). */
function MoveToStage({ task, board }: { task: TaskRow; board: BoardRow }) {
  const columns = columnsOf(board).filter((c) => c.id !== task.status);
  if (!columns.length) return null;
  return (
    <Popover
      align="right"
      trigger={
        <IconButton className="h-5 w-5 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100" aria-label="Move to stage">
          <MoveRight size={11} />
        </IconButton>
      }
    >
      {(close) => (
        <div onClick={(e) => e.stopPropagation()}>
          <Menu
            close={close}
            items={columns.map((c) => ({
              label: c.name,
              onClick: () => {
                noteGatedMove(board, task.id, c.id);
                void setTaskField(task.id, { status: c.id });
              },
            }))}
          />
        </div>
      )}
    </Popover>
  );
}

function Chip({ icon, label, danger }: { icon: ReactNode; label: string; danger?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-[5px] bg-neutral-100 px-1.5 py-px text-xs font-medium dark:bg-neutral-800', danger ? 'text-red-500' : 'text-neutral-500 dark:text-neutral-400')}>
      {icon}
      {label}
    </span>
  );
}
