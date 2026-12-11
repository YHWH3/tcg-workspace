import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router';
import { ArrowUpRight, ChevronDown, ClipboardList, RefreshCw, Search } from 'lucide-react';
import { toDateOnlyInZone } from '../../../shared/dates';
import { fieldsOf, formatFieldValue, propKey } from '../../../shared/fields';
import { cmpOrder } from '../../../shared/order';
import { recordHref } from '../../../shared/recordRoutes';
import { familyName, PATRON_STAGES, WEBSITE_INBOX_ID, WI_FIELD, wiKey } from '../../../shared/websiteInbox';
import { accessClientStore } from '../../core/accessClient';
import { api, getToken } from '../../core/api';
import { authStore } from '../../core/auth';
import { db, type LocalRow } from '../../core/db';
import { useStore } from '../../core/store';
import { useUsers } from '../../core/users';
import { Button, Input, Select } from '../../core/ui';
import { useWorkspaceLocale } from '../../core/workspaceLocale';

type Receipt = { sequence: number; receivedAt: number; formId: string; recordId: string; boardId: string };
type ReceiptPage = { items: Receipt[]; next: number | null };
type Response = {
  key: string;
  record: LocalRow;
  board: LocalRow;
  form: string;
  source: 'Website' | 'Website via Zoho' | 'Workspace';
  received: string;
  status: string;
  family: string;
  details: [string, string][];
};
const text = (value: unknown) => typeof value === 'string' ? value : '';
const link = 'inline-flex min-h-11 items-center gap-1 rounded-lg px-3 text-sm font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800';
const field = 'h-auto min-h-11 min-w-0 max-w-full text-sm';
const formNames = new Map([['collab', 'Collaboration'], ['intern', 'Internship'], ['vol-short-term', 'Short-term volunteer']]);
const muted = 'text-neutral-600 dark:text-neutral-400';

export function FormResponses() {
  const auth = useStore(authStore);
  const access = useStore(accessClientStore);
  if (!auth.user || access.status !== 'ready') return <p role="status" className="p-6">Checking access to responses…</p>;
  return <ResponseList key={auth.user.id + ':' + getToken() + ':' + access.epoch} />;
}

function ResponseList() {
  const [search, setSearch] = useState('');
  const [source, setSource] = useState('');
  const [form, setForm] = useState('');
  const [status, setStatus] = useState('');
  const [owner, setOwner] = useState('');
  const [archive, setArchive] = useState(false);
  const [limit, setLimit] = useState(30);
  const [request, setRequest] = useState<{ before: number | null }>({ before: null });
  const [loading, setLoading] = useState(true);
  const [index, setIndex] = useState<ReceiptPage | null>(null);
  const [failed, setFailed] = useState(false);
  const users = useUsers();
  const locale = useWorkspaceLocale();
  const zone = locale.settings?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const term = search.trim().toLowerCase();
  const searching = Boolean(term);
  const reload = () => setRequest({ before: null });
  const userName = (id: string) => {
    const user = users.find(u => u.id === id);
    return user?.name || user?.username || 'Unknown user';
  };

  useEffect(() => {
    let current = true;
    const token = getToken();
    const epoch = accessClientStore.get().epoch;

    const load = async () => {
      setFailed(false);
      setLoading(true);
      const path = '/api/forms/responses/index' + (request.before ? '?before=' + request.before : '');
      const page = await api<ReceiptPage>(path);
      if (!current || token !== getToken() || epoch !== accessClientStore.get().epoch) return;
      setIndex(previous => request.before && previous?.next === request.before
        ? { items: previous.items.concat(page.items), next: page.next }
        : page);
      setLoading(false);
    };
    void load().catch(() => {
      if (current) { setIndex(null); setFailed(true); setLoading(false); }
    });
    window.addEventListener('online', reload);
    window.addEventListener('focus', reload);
    window.addEventListener('ws-records-changed', reload);
    return () => {
      current = false;
      window.removeEventListener('online', reload);
      window.removeEventListener('focus', reload);
      window.removeEventListener('ws-records-changed', reload);
    };
  }, [request]);

  const data = useLiveQuery(async () => {
    const [website, boards, forms, tasks] = await Promise.all([
      db.tasks.where('boardId').equals(WEBSITE_INBOX_ID).toArray(),
      db.boards.toArray(),
      db.collection('forms').toArray(),
      db.tasks.bulkGet(index?.items.map(item => item.recordId) ?? []),
    ]);
    const answers = new Map<string, string>();
    if (searching) {
      const ids = new Set([...website, ...tasks].flatMap(r => r && !r.deleted ? [r.id] : []));
      const blocks = await db.blocks.where('pageId').anyOf([...ids]).toArray();
      for (const block of blocks) {
        if (block.deleted || !block.text) continue;
        const parent = text(block.pageId);
        answers.set(parent, (answers.get(parent) ?? '') + ' ' + text(block.text));
      }
    }
    return { website, boards, forms, tasks, receipts: index?.items ?? [], answers };
  }, [index, searching]);

  const rows = useMemo(() => {
    if (!data) return [];
    const boards = new Map(data.boards.filter(b => !b.deleted && !b.archived).map(b => [b.id, b]));
    const forms = new Map(data.forms.filter(f => !f.deleted).map(f => [f.id, f]));
    const responses: Response[] = [];
    const add = (record: LocalRow, board: LocalRow, receipt?: Receipt) => {
      if (record.deleted || record.boardId !== board.id) return;
      const website = !receipt && board.id === WEBSITE_INBOX_ID;
      const form = receipt && forms.get(receipt.formId);
      if (receipt && (!form || form.databaseId !== board.id)) return;
      const columns = (board.columns ?? []) as { id: string; name: string }[];
      const stage = website && PATRON_STAGES.find(item => item.id === record[wiKey(WI_FIELD.stage)]);
      const status = columns.find(col => col.id === record.status)?.name || (stage && stage.name) || 'No status';
      const details: [string, string][] = [];
      const questions = new Map<string, string>();
      if (form && Array.isArray(form.fields)) for (const spec of form.fields) {
        if (!spec?.fieldKey) continue;
        questions.set(spec.fieldKey, spec.label);
        const value = spec.fieldKey === 'status' ? status : text(record[spec.fieldKey]);
        if (!spec.fieldKey.startsWith('p_') && value) details.push([spec.label || spec.fieldKey, value]);
      }
      for (const def of fieldsOf({ fields: board.fields })) {
        if (form && !questions.has(propKey(def.id))) continue;
        if (def.type === 'relation') continue;
        const value = record[propKey(def.id)];
        const label = def.type === 'checkbox' && typeof value === 'boolean'
          ? (value ? 'Yes' : 'No') : formatFieldValue(def, value, { userName });
        if (label) details.push([questions.get(propKey(def.id)) || def.name, label]);
      }
      const time = receipt?.receivedAt ?? Number(record.createdAt);
      const received = (website && text(record[wiKey(WI_FIELD.received)])) ||
        (Number.isFinite(time) && time > 0 && time < 8640000000000000 ? toDateOnlyInZone(time, zone) ?? '' : '');
      const family = text(record[wiKey(WI_FIELD.family)]);
      const raw = text(record[wiKey(WI_FIELD.source)]);
      const recovered = raw.endsWith(' (Zoho recovery)');
      const name = raw.replace(/ \(Zoho recovery\)$/, '');
      const label = formNames.get(name);
      responses.push({
        key: receipt ? 'form-' + receipt.sequence : 'web-' + record.id,
        record, board, status, details, received,
        family: family ? familyName(family) : '',
        source: website ? recovered ? 'Website via Zoho' : 'Website' : 'Workspace',
        form: text(form?.title) || label || (name ? familyName(name) : family === 'patrons' ? 'Patron' : '') || text(board.name) || 'Untitled form',
      });
    };
    const inbox = boards.get(WEBSITE_INBOX_ID);
    const publicIds = new Set(data.receipts.map(r => r.recordId));
    if (inbox) for (const record of data.website) {
      if (!record.parentId && !publicIds.has(record.id)) add(record, inbox);
    }
    data.receipts.forEach((receipt, i) => {
      const record = data.tasks[i];
      const board = boards.get(receipt.boardId);
      if (record && board) add(record, board, receipt);
    });
    return responses.sort((a, b) => b.received.localeCompare(a.received) ||
      Number(b.record.createdAt) - Number(a.record.createdAt) || a.key.localeCompare(b.key));
  }, [data, users, zone]);

  const visible = rows.filter(row => Boolean(row.record.archived) === archive);
  const filtered = visible.filter(row => (!source || row.source === source) && (!form || row.form === form) &&
    (!status || row.status === status) && (!owner || (row.record.assigneeId || 'unassigned') === owner) &&
    (!term || [row.record.title, row.form, row.family, data?.answers.get(row.record.id), ...row.details.flat()].join(' ').toLowerCase().includes(term)));
  const options = (values: string[]) => [...new Set(values)].sort().map(value => <option key={value} value={value}>{value}</option>);
  const clear = () => { setSearch(''); setSource(''); setForm(''); setStatus(''); setOwner(''); };
  return <div className="h-full min-w-0 overflow-y-auto">
    <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-7 lg:p-10">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><ClipboardList aria-hidden size={22} />Forms</h1>
        <nav className="flex flex-wrap items-center" aria-label="Forms views">
          <Link to="/website" className={link}>Response desk</Link>
          <Link to="/forms" className={link}>Form operations</Link>
          <Button className="min-h-11" onClick={reload} aria-label="Refresh submissions"><RefreshCw size={16} /></Button>
        </nav>
      </header>
      <div className="flex flex-wrap gap-2 border-b border-neutral-200 dark:border-neutral-700">
        {['Submissions', 'Archived'].map((name, i) => <button key={name} type="button" aria-pressed={archive === Boolean(i)}
          onClick={() => { setArchive(Boolean(i)); clear(); }}
          className="min-h-11 border-b-2 border-transparent px-3 text-sm font-medium aria-pressed:border-current">
          {name} {data && !loading && <span className={muted}>{rows.filter(r => Boolean(r.record.archived) === Boolean(i)).length}</span>}
        </button>)}
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-2 min-[360px]:grid-cols-2 lg:grid-cols-4">
        <label className="relative col-span-full min-w-0">
          <Search aria-hidden size={17} className="absolute left-3 top-3.5 text-neutral-500" />
          <Input aria-label="Search submissions" className={field + ' w-full pl-10'} placeholder="Search names, forms or answers" value={search} onChange={e => setSearch(e.target.value)} />
        </label>
        <Select className={field} aria-label="Source" value={source} onChange={e => { setSource(e.target.value); setForm(''); }}>
          <option value="">All sources</option><option>Website</option><option>Website via Zoho</option><option>Workspace</option>
        </Select>
        <Select className={field} aria-label="Form" value={form} onChange={e => setForm(e.target.value)}>
          <option value="">All forms</option>{options(visible.filter(r => !source || r.source === source).map(r => r.form))}
        </Select>
        <Select className={field} aria-label="Status" value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">All statuses</option>{options(visible.map(r => r.status))}
        </Select>
        <Select className={field} aria-label="Assigned to" value={owner} onChange={e => setOwner(e.target.value)}>
          <option value="">All owners</option><option value="unassigned">Unassigned</option>
          {users.map(u => <option key={u.id} value={u.id}>{u.name || u.username}</option>)}
        </Select>
      </div>
      {failed && <p role="alert">Workspace form receipts could not be verified. Showing synced website records. Reconnect and refresh.</p>}
      {index?.next && <p role="status">More Workspace receipts are available. Filters apply to the loaded submissions.</p>}
      <div className="flex min-h-11 items-center justify-between gap-3">
        <p role="status" className={'text-sm ' + muted}>{!data || loading ? 'Loading submissions…' :
          filtered.length + (filtered.length === 1 ? ' response' : ' responses') + ' · newest first'}</p>
        {(term || form || source || owner || status) && <Button className="min-h-11" onClick={clear}>Clear filters</Button>}
      </div>
      {data && !loading && !filtered.length && <p>No matching submissions in the loaded records.</p>}
      <ul className="divide-y divide-neutral-200 rounded-xl border border-neutral-200 dark:divide-neutral-700 dark:border-neutral-700">
        {filtered.slice(0, limit).map(row => <ResponseItem key={row.key} row={row} owner={row.record.assigneeId ? userName(text(row.record.assigneeId)) : 'Unassigned'} />)}
      </ul>
      {(filtered.length > limit || index?.next) && <Button className="min-h-11" disabled={loading} onClick={() => {
        if (filtered.length <= limit && index?.next) setRequest({ before: index.next });
        setLimit(n => n + 80);
      }}>Load more submissions</Button>}
    </div>
  </div>;
}

function ResponseItem({ row, owner }: { row: Response; owner: string }) {
  const [open, setOpen] = useState(false);
  const { record, board } = row;
  const id = 'response-' + row.key;
  const title = text(record.title);
  const divider = title.lastIndexOf(' · ');
  const subject = title.slice(0, divider);
  const repeatedName = divider > 0 && subject.endsWith('— ' + title.slice(divider + 3));
  const notes = useLiveQuery(async () => {
    if (!open) return [];
    const blocks = await db.blocks.where('pageId').equals(record.id).toArray();
    return blocks.filter(block => !block.deleted && text(block.text)).sort((a, b) => cmpOrder(a.order, b.order));
  }, [open, record.id]);
  return <li className="min-w-0 text-sm [overflow-wrap:anywhere]">
    <button aria-expanded={open} aria-controls={id} type="button" onClick={() => setOpen(!open)}
      className="grid min-h-11 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-lg p-4 text-left hover:bg-neutral-50 focus-visible:ring-2 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] dark:hover:bg-neutral-900">
      <span className="min-w-0"><span className="block font-semibold">{repeatedName ? subject : title || 'Untitled submission'}</span>
        <span className={'block text-xs ' + muted}>{row.form} · {row.source}{row.family && row.family !== row.form && ' · ' + row.family}</span></span>
      <span className="col-span-2 flex flex-wrap items-center gap-2 md:col-span-1 md:flex-col md:items-start md:gap-1"><span className="rounded-md bg-neutral-100 px-2 py-1 text-xs font-medium dark:bg-neutral-800">{row.status}</span>
        <span className={'text-xs ' + muted}>{owner}</span></span>
      <span className={'col-span-2 text-xs tabular-nums md:col-span-1 ' + muted}>{row.received || 'Date unavailable'}{record.dueDate ? ' · Due ' + text(record.dueDate) : ''}</span>
      <ChevronDown aria-hidden size={16} className={'col-start-2 row-start-1 md:col-start-4 ' + (open ? 'rotate-180' : '')} />
    </button>
    <div id={id} hidden={!open} className="space-y-4 px-4 pb-5 sm:px-6">
      {open && <>
        {row.source === 'Workspace' && <p className={muted}>Current answers on the linked record. Open the full record for attachments and edits.</p>}
        <dl className="grid gap-3 border-t border-neutral-200 pt-4 sm:grid-cols-2 dark:border-neutral-700">
          {row.details.map(([name, value], i) => <div key={i} className="min-w-0">
            <dt className={'text-xs ' + muted}>{name}</dt><dd className="whitespace-pre-wrap">{value}</dd>
          </div>)}
        </dl>
        {notes?.map(block => <p key={block.id} className={/^h[123]$/.test(text(block.type)) ? 'font-semibold' : 'whitespace-pre-wrap'}>{text(block.text)}</p>)}
        <Link className={link + ' bg-neutral-100 dark:bg-neutral-800'} to={recordHref(board.id, undefined, record.id)}>
          Open full record <ArrowUpRight size={15} aria-hidden />
        </Link>
      </>}
    </div>
  </li>;
}
