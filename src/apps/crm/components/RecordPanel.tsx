import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  CalendarPlus,
  Check,
  ExternalLink,
  History,
  Link2,
  Lock,
  Mail,
  Phone,
  Plus,
  RefreshCw,
  ShieldCheck,
  Star,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  CRM_CONSENT_CHANNELS,
  CRM_CONSENT_SCOPES,
  CRM_ENDPOINT_KINDS,
  type CrmConsentChannel,
  type CrmConsentDto,
  type CrmConsentScope,
  type CrmEndpointDto,
  type CrmEndpointKind,
  type PersonDetailResponse,
} from '../../../../shared/crm/identity';
import type { TimelineEntryDto } from '../../../../shared/crm/programmes';
import { rebirthBookingPath } from '../../../../shared/crm/externalBookings';
import { CRM_PROJECTION, isCrmProjectionKey } from '../../../../shared/crm/projection';
import { fieldsOf } from '../../../../shared/fields';
import { crmStatusStore, hasCrmCapability } from '../../../core/crmStatus';
import { link, unlinkEnds, useLinks } from '../../../core/links';
import { useLayoutMode } from '../../../core/mobile';
import { recordNoun, recordTitle, stagesOf } from '../../../core/records';
import { useStore } from '../../../core/store';
import { mutate, onlineStore } from '../../../core/sync/engine';
import { AdaptiveDialog, Sheet } from '../../../core/ui';
import { QuickActivityComposer, type QuickActivityTarget } from './QuickActivityComposer';
import { cn } from '../../../core/utils';
import { FieldRow } from '../../../modules/boards/FieldValue';
import { columnIdFor, type BoardRow, type TaskRow } from '../../../modules/boards/api';
import {
  addPersonEndpoint,
  CrmTransportError,
  describeCommandError,
  fetchPersonDetail,
  fetchTimeline,
  recordPersonConsent,
  retirePersonEndpoint,
  setPrimaryPersonEndpoint,
} from '../api';
import { useCrmDatabases } from '../hooks/useCrmDatabases';
import { StatusPill } from './StatusPill';

export type PanelTabId = 'overview' | 'endpoints' | 'affiliations' | 'timeline' | string;

export interface RecordPanelExtraTab {
  id: string;
  label: string;
  render: () => React.ReactNode;
}

export interface RecordPanelProps {
  board: BoardRow;
  record: TaskRow;
  onClose: () => void;
  entityKind?: 'person' | 'organisation' | 'application' | 'activity' | 'opportunity';
  extraTabs?: RecordPanelExtraTab[];
  initialTab?: PanelTabId;
  headerActions?: React.ReactNode;
  renderTimeline?: (recordId: string) => React.ReactNode;
}

function EndpointIcon({ kind }: { kind: CrmEndpointKind }) {
  if (kind === 'email') return <Mail size={14} aria-hidden="true" />;
  if (kind === 'phone' || kind === 'whatsapp') return <Phone size={14} aria-hidden="true" />;
  return <Link2 size={14} aria-hidden="true" />;
}

export function RecordPanel({
  board,
  record,
  onClose,
  entityKind = 'person',
  extraTabs = [],
  initialTab = 'overview',
  headerActions,
  renderTimeline,
}: RecordPanelProps) {
  const layout = useLayoutMode();
  const isOffline = !useStore(onlineStore);
  const crmStatus = useStore(crmStatusStore);
  const canReadPayments = entityKind === 'person' && hasCrmCapability(crmStatus.data, 'crm.finance.read');
  const { peopleDb, orgsDb, affiliationsDb, tasks, links } = useCrmDatabases();
  const linksAll = useLinks();
  const fields = fieldsOf(board);
  const cols = stagesOf(board);
  const noun = recordNoun(board);
  const currentCol = cols.length ? cols.find((c) => c.id === columnIdFor(record, board)) : undefined;

  const [tab, setTab] = useState<PanelTabId>(initialTab);
  const [titleDraft, setTitleDraft] = useState(String(record.title ?? ''));
  useEffect(() => {
    setTitleDraft(String(record.title ?? ''));
  }, [record.id, record.title]);

  // S1 Person Endpoints & Consents state
  const [detail, setDetail] = useState<PersonDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const detailRequest = useRef(0);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [epKind, setEpKind] = useState<CrmEndpointKind>('email');
  const [epValue, setEpValue] = useState('');
  const [epPrimary, setEpPrimary] = useState(true);

  const [cChannel, setCChannel] = useState<CrmConsentChannel>('email');
  const [cScope, setCScope] = useState<CrmConsentScope>('transactional');
  const [cStatus, setCStatus] = useState<'granted' | 'withdrawn'>('granted');
  const [cSource, setCSource] = useState('manual');
  const [cEvidence, setCEvidence] = useState('');

  // S1 Affiliations quick-link state
  const [affPeerId, setAffPeerId] = useState('');
  const [affRole, setAffRole] = useState('');
  const [followUpOpen, setFollowUpOpen] = useState(false);

  const activityTarget: QuickActivityTarget | undefined =
    entityKind === 'person'
      ? { id: record.id, linkField: 'f_people' }
      : entityKind === 'organisation'
        ? { id: record.id, linkField: 'f_orgs' }
        : entityKind === 'application'
          ? { id: record.id, linkField: 'f_applications' }
          : entityKind === 'opportunity'
            ? { id: record.id, linkField: 'f_opportunities' }
            : undefined;

  // Unified timeline state (S2+)
  const [tlItems, setTlItems] = useState<TimelineEntryDto[]>([]);
  const [tlNext, setTlNext] = useState<string | null>(null);
  const [tlLoading, setTlLoading] = useState(false);
  const [tlError, setTlError] = useState<string | null>(null);
  const [tlPartial, setTlPartial] = useState(false);
  const [timelineKind, setTimelineKind] = useState('');
  const timelineKinds = [...new Set(tlItems.map((item) => item.kind))];
  const visibleTimeline = timelineKind ? tlItems.filter((item) => item.kind === timelineKind) : tlItems;
  const timelineGeneration = useRef(0);

  const loadTimeline = useCallback(async (cursor?: string) => {
    const generation = ++timelineGeneration.current;
    setTlLoading(true);
    setTlError(null);
    try {
      const res = await fetchTimeline(record.id, cursor);
      if (generation !== timelineGeneration.current) return;
      setTlItems((prev) => (cursor ? [...prev, ...res.items] : res.items));
      if (!cursor) setTimelineKind('');
      setTlNext(res.next);
      setTlPartial(res.partial);
    } catch (err) {
      if (generation === timelineGeneration.current) setTlError(describeCommandError(err));
    } finally {
      if (generation === timelineGeneration.current) setTlLoading(false);
    }
  }, [record.id]);

  useEffect(() => {
    setTimelineKind('');
    setTlItems([]);
    setTlNext(null);
    setTlError(null);
    setTlPartial(false);
    setTlLoading(false);
    if (tab === 'timeline' && !isOffline && !renderTimeline) {
      void loadTimeline();
    }
    return () => { timelineGeneration.current += 1; };
  }, [record.id, tab, isOffline, renderTimeline, loadTimeline]);

  const loadDetail = useCallback(async () => {
    if (entityKind !== 'person') return;
    const request = ++detailRequest.current;
    setDetailLoading(true);
    setDetailError(null);
    try {
      const res = await fetchPersonDetail(record.id);
      if (request === detailRequest.current) setDetail(res);
    } catch (err) {
      if (request === detailRequest.current) {
        setDetail(null);
        setDetailError(err instanceof CrmTransportError ? err.userMessage : 'Could not load Person details.');
      }
    } finally {
      if (request === detailRequest.current) setDetailLoading(false);
    }
  }, [entityKind, record.id]);

  useEffect(() => {
    setDetail(null);
    if (entityKind === 'person') {
      void loadDetail();
    }
    return () => { detailRequest.current += 1; };
  }, [entityKind, record.id, loadDetail, canReadPayments]);

  useEffect(() => {
    if (!canReadPayments || isOffline || tab !== 'overview') return;
    const refresh = () => { void loadDetail(); };
    window.addEventListener('ws-records-changed', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('ws-records-changed', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [canReadPayments, isOffline, loadDetail, tab]);

  const paymentStatuses = canReadPayments && !isOffline && detail?.personId === record.id
    ? detail.recentPaymentStatuses
    : undefined;

  const projectionEntries = Object.entries(record)
    .filter(([k, v]) => k !== CRM_PROJECTION.paymentStatus && isCrmProjectionKey(k) && v !== undefined && v !== null && v !== '')
    .sort((a, b) => a[0].localeCompare(b[0]));

  const mergedIntoRaw = record[CRM_PROJECTION.mergedInto];
  const mergedIntoId =
    typeof mergedIntoRaw === 'string' && mergedIntoRaw
      ? mergedIntoRaw
      : detail?.mergedInto ?? null;
  const isArchivedPerson = entityKind === 'person' && (record.archived === true || Boolean(mergedIntoId));

  const commitTitle = () => {
    if (isArchivedPerson) return;
    const trimmed = titleDraft.trim();
    if (trimmed !== String(record.title ?? '')) {
      void mutate('tasks', record.id, { title: trimmed || 'Untitled' });
    }
  };

  const handleAddEndpoint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isOffline || actionBusy || !epValue.trim()) return;
    setActionBusy(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await addPersonEndpoint(
        {
          personId: record.id,
          kind: epKind,
          value: epValue.trim(),
          source: 'manual',
          makePrimary: epPrimary,
        },
        detail ? { expected: { [record.id]: detail.rev } } : undefined,
      );
      if (res.ok) {
        setEpValue('');
        setActionNotice(res.result.already ? 'Endpoint already recorded on this person.' : 'Added endpoint.');
        await loadDetail();
      } else {
        setActionError(describeCommandError(res));
        if (res.error === 'stale') await loadDetail();
      }
    } catch (err) {
      setActionError(describeCommandError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleSetPrimary = async (ep: CrmEndpointDto) => {
    if (isOffline || actionBusy || ep.isPrimary || ep.retiredAt !== null) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const res = await setPrimaryPersonEndpoint(
        { endpointId: ep.id },
        detail ? { expected: { [record.id]: detail.rev } } : undefined,
      );
      if (res.ok) {
        setActionNotice(`Set ${ep.valueRaw} as primary ${ep.kind}.`);
        await loadDetail();
      } else {
        setActionError(describeCommandError(res));
      }
    } catch (err) {
      setActionError(describeCommandError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleRetire = async (ep: CrmEndpointDto) => {
    if (isOffline || actionBusy || ep.retiredAt !== null) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const res = await retirePersonEndpoint(
        { endpointId: ep.id },
        detail ? { expected: { [record.id]: detail.rev } } : undefined,
      );
      if (res.ok) {
        setActionNotice(`Retired ${ep.valueRaw}.`);
        await loadDetail();
      } else {
        setActionError(describeCommandError(res));
      }
    } catch (err) {
      setActionError(describeCommandError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleRecordConsent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isOffline || actionBusy || !cSource.trim()) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const res = await recordPersonConsent(
        {
          personId: record.id,
          channel: cChannel,
          scope: cScope,
          status: cStatus,
          source: cSource.trim(),
          ...(cEvidence.trim() ? { evidenceRef: cEvidence.trim() } : {}),
        },
        detail ? { expected: { [record.id]: detail.rev } } : undefined,
      );
      if (res.ok) {
        setCEvidence('');
        setActionNotice(`Recorded ${cChannel} (${cScope}): ${cStatus}.`);
        await loadDetail();
      } else {
        setActionError(describeCommandError(res));
      }
    } catch (err) {
      setActionError(describeCommandError(err));
    } finally {
      setActionBusy(false);
    }
  };

  // Affiliations resolution (legacy Works at + Affiliations records if present)
  const peerOptions = entityKind === 'person'
    ? tasks.filter((t) => !t.deleted && orgsDb && t.boardId === orgsDb.id)
    : tasks.filter((t) => !t.deleted && peopleDb && t.boardId === peopleDb.id);

  const directWorksIds = useMemo(() => {
    const fWorks = fields.find((f) => f.id === 'f_works' || f.id === 'f_people');
    if (!fWorks || fWorks.type !== 'relation') return [];
    const primary = fWorks.relation?.primary === true;
    return linksAll
      .filter((l) => !l.deleted && l.kind === 'relation' && l.fieldId === fWorks.id && (primary ? l.fromId === record.id : l.toId === record.id))
      .map((l) => String(primary ? l.toId : l.fromId));
  }, [fields, linksAll, record.id]);

  const addQuickAffiliation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!affPeerId) return;
    if (affificationsAvailable()) {
      // Create an affiliation record when db_affiliations is installed
      const affId = crypto.randomUUID();
      const affBoardId = affiliationsDb!.id;
      const personId = entityKind === 'person' ? record.id : affPeerId;
      const orgId = entityKind === 'person' ? affPeerId : record.id;
      const pName = recordTitle(tasks.find((t) => t.id === personId));
      const oName = recordTitle(tasks.find((t) => t.id === orgId));
      await mutate('tasks', affId, {
        boardId: affBoardId,
        title: `${pName} — ${oName}`,
        status: 'active',
        p_f_role: affRole.trim() || null,
        createdAt: Date.now(),
      });
      await link({ type: 'record', id: affId }, { type: 'record', id: personId }, 'relation', 'f_person');
      await link({ type: 'record', id: affId }, { type: 'record', id: orgId }, 'relation', 'f_org');
    } else if (entityKind === 'person') {
      await link({ type: 'record', id: record.id }, { type: 'record', id: affPeerId }, 'relation', 'f_works');
    }
    setAffPeerId('');
    setAffRole('');
    setActionNotice('Linked affiliation.');
  };

  function affificationsAvailable() {
    return Boolean(affiliationsDb && peopleDb && orgsDb);
  }

  const tabs: { id: PanelTabId; label: string }[] = [
    { id: 'overview', label: 'Overview' },
    ...extraTabs.map((t) => ({ id: t.id, label: t.label })),
    ...(entityKind === 'person' ? [{ id: 'endpoints', label: 'Endpoints & Consent' }] : []),
    ...(entityKind === 'person' || entityKind === 'organisation' ? [{ id: 'affiliations', label: 'Affiliations' }] : []),
    { id: 'timeline', label: 'Timeline' },
  ];

  const activeExtra = extraTabs.find((t) => t.id === tab);

  const content = (
    <div className="flex h-full min-h-0 flex-col bg-[var(--crm-surface)] text-[var(--crm-text)]">
      {/* Header: compact action bar, then identity */}
      <div className="border-b border-[var(--crm-border)] px-5 pb-4 pt-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 text-xs text-[var(--crm-text-muted)]">
            <span>{noun}</span>
            {currentCol && <StatusPill label={currentCol.name} color={currentCol.color} />}
          </div>
          <div className="crm-panel-actions flex shrink-0 items-center gap-0.5">
            {headerActions}
            {activityTarget && (
              <button
                type="button"
                onClick={() => setFollowUpOpen(true)}
                title="Log follow-up activity"
                className="crm-btn-secondary !min-h-7 !border-transparent !px-2 !text-xs hover:!border-[var(--crm-border)]"
              >
                <CalendarPlus size={13} aria-hidden="true" />
                <span className="max-sm:sr-only">Follow-up</span>
              </button>
            )}
            <Link
              to={`/boards/${board.id}/tasks/${record.id}`}
              className="crm-btn-secondary !min-h-7 !border-transparent !px-2 !text-xs hover:!border-[var(--crm-border)]"
              title="Open full record in Workspace"
            >
              <ExternalLink size={13} aria-hidden="true" />
              <span className="max-sm:sr-only">Workspace</span>
            </Link>
            <button type="button" onClick={onClose} aria-label="Close record panel" className="crm-icon-btn">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="mt-3 flex items-start gap-3">
          <span
            aria-hidden="true"
            className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--crm-text)_8%,transparent)] text-sm font-semibold"
          >
            {(titleDraft.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('') || '?').toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <input
              type="text"
              aria-label={`${noun} name`}
              readOnly={isArchivedPerson}
              disabled={isArchivedPerson}
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
              className="-ml-1 w-full min-w-0 rounded border border-transparent bg-transparent px-1 py-0 text-xl font-semibold leading-snug tracking-tight hover:border-[var(--crm-border)] focus:border-[var(--crm-border-strong)] focus:outline-none"
            />
            {entityKind === 'person' && (
              <div className="mt-1 flex flex-col gap-0.5 text-xs text-[var(--crm-text-muted)]">
                {typeof record._crm_primary_email === 'string' && record._crm_primary_email && (
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <Mail size={12} aria-hidden="true" className="shrink-0" />
                    <span className="truncate">{record._crm_primary_email}</span>
                  </span>
                )}
                {typeof record._crm_primary_phone === 'string' && record._crm_primary_phone && (
                  <span className="inline-flex items-center gap-1.5">
                    <Phone size={12} aria-hidden="true" className="shrink-0" />
                    <span>{record._crm_primary_phone}</span>
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {isArchivedPerson && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--crm-warn-border)] bg-[var(--crm-warn-bg)] px-4 py-2.5 text-xs text-[var(--crm-warn-text)]"
        >
          <span className="font-semibold">This person record was merged and archived.</span>
          {mergedIntoId && (
            <Link
              to={`/crm/people/${mergedIntoId}`}
              className="inline-flex min-h-9 items-center font-semibold underline"
            >
              Open canonical person
            </Link>
          )}
        </div>
      )}

      {/* Stage switcher bar when stages exist */}
      {cols.length > 0 && (
        <div className="flex items-center justify-between gap-2 border-b border-[var(--crm-border)] px-5 py-2 text-xs">
          <label htmlFor={`panel-stage-${record.id}`} className="font-medium text-[var(--crm-text-muted)]">
            Stage
          </label>
          <select
            id={`panel-stage-${record.id}`}
            aria-label="Stage"
            disabled={isArchivedPerson}
            className="crm-select !w-auto !text-xs"
            value={columnIdFor(record, board)}
            onChange={(e) => void mutate('tasks', record.id, { status: e.target.value })}
          >
            {cols.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Segmented tabs */}
      <div
        role="tablist"
        aria-label="Record sections"
        className="crm-tabs shrink-0 px-5"
      >
        {tabs.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.id)}
              className="crm-tab shrink-0"
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Body */}
      <div
        role="region"
        aria-label="Record details content"
        tabIndex={0}
        className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-5"
      >
        {actionError && (
          <div
            role="alert"
            className="rounded-lg border px-3 py-2 text-xs"
            style={{
              backgroundColor: 'var(--crm-err-bg)',
              color: 'var(--crm-err-text)',
              borderColor: 'var(--crm-err-border)',
            }}
          >
            {actionError}
          </div>
        )}
        {actionNotice && (
          <div
            role="status"
            className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
            style={{
              backgroundColor: 'var(--crm-ok-bg)',
              color: 'var(--crm-ok-text)',
              borderColor: 'var(--crm-ok-border)',
            }}
          >
            <span>{actionNotice}</span>
            <button type="button" onClick={() => setActionNotice(null)} className="underline">
              Dismiss
            </button>
          </div>
        )}

        {activeExtra ? (
          activeExtra.render()
        ) : tab === 'overview' ? (
          <div className="space-y-4">
            {canReadPayments && !isOffline && (Boolean(paymentStatuses?.length) || detailError) && (
              <section aria-label="Recent payment statuses" aria-busy={detailLoading} className="border-t border-[var(--crm-border)] pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="crm-label">Recent payment statuses</h3>
                  <button type="button" disabled={detailLoading} onClick={() => void loadDetail()} className="crm-btn-secondary !text-xs">
                    <RefreshCw size={13} aria-hidden="true" />
                    Refresh
                  </button>
                </div>
                {detailError && <p role="alert" className="text-xs">{detailError}</p>}
                <dl className="mt-2 space-y-2 text-xs">
                  {paymentStatuses?.map(({ id, kind, label, status }) => (
                    <div key={`${kind}:${id}`} className="flex flex-wrap items-center justify-between gap-2">
                      <dt className="min-w-0 break-words">{label} <span className="capitalize text-[var(--crm-text-muted)]">· {kind}</span></dt>
                      <dd className="capitalize">{status.replaceAll('_', ' ')}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}
            {projectionEntries.length > 0 && (
              <section className="border-t border-[var(--crm-border)] pt-3 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--crm-text-muted)]">
                  <Lock size={12} aria-hidden="true" />
                  <span>CRM projections (server-owned)</span>
                </div>
                <dl className="grid grid-cols-1 gap-1.5 text-xs sm:grid-cols-2">
                  {projectionEntries.map(([k, v]) => (
                    <div key={k} className="flex flex-col">
                      <dt className="text-[11px] text-[var(--crm-text-muted)]">{k.replace(/^_crm_/, '').replace(/_/g, ' ')}</dt>
                      <dd className="font-medium break-words">
                        {typeof v === 'object' ? JSON.stringify(v) : String(v)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}

            <section className="space-y-2.5">
              <h3 className="crm-label">
                Fields
              </h3>
              <p className="text-[11px] text-[var(--crm-text-muted)]">
                Relationship fields sync to all signed-in accounts. Record health, screening or payment evidence in protected sections.
              </p>
              <div className="grid grid-cols-[120px_1fr] items-center gap-x-3 gap-y-2.5 text-sm">
                {fields.map((f) => (
                  <FieldRow key={f.id} field={f} task={record} />
                ))}
              </div>
            </section>
          </div>
        ) : tab === 'endpoints' && entityKind === 'person' ? (
          <div className="space-y-5">
            {detailLoading && !detail ? (
              <div className="space-y-2" aria-busy="true">
                <div className="crm-skeleton h-10 w-full" />
                <div className="crm-skeleton h-20 w-full" />
              </div>
            ) : detailError ? (
              <div className="space-y-2 rounded-lg border border-[var(--crm-border)] p-3 text-xs">
                <p>{detailError}</p>
                <button type="button" onClick={() => void loadDetail()} className="crm-btn-secondary !min-h-9 !text-xs">
                  <RefreshCw size={13} aria-hidden="true" />
                  <span>Retry</span>
                </button>
              </div>
            ) : (
              <>
                {detail && detail.duplicateCandidates.length > 0 && (
                  <div
                    role="status"
                    className="rounded-lg border p-3 text-xs"
                    style={{
                      backgroundColor: 'var(--crm-warn-bg)',
                      color: 'var(--crm-warn-text)',
                      borderColor: 'var(--crm-warn-border)',
                    }}
                  >
                    <p className="font-semibold">Possible duplicate flagged ({detail.duplicateCandidates.length})</p>
                    {detail.duplicateCandidates.map((d) => (
                      <p key={d.id} className="mt-1">
                        {d.reason} — review under People → Duplicates.
                      </p>
                    ))}
                  </div>
                )}

                {detail && detail.aliases && detail.aliases.length > 0 && (
                  <section className="border-t border-[var(--crm-border)] pt-3 text-xs space-y-1.5">
                    <p className="font-semibold text-[var(--crm-text)]">
                      Merged alias records ({detail.aliases.length})
                    </p>
                    <ul className="flex flex-wrap gap-2">
                      {detail.aliases.map((aliasId) => (
                        <li key={aliasId}>
                          <Link
                            to={`/crm/people/${aliasId}`}
                            className="font-medium text-[var(--crm-primary)] hover:underline"
                          >
                            {aliasId}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                <section className="space-y-3">
                  <h3 className="crm-label">
                    Contact endpoints
                  </h3>
                  <ul className="space-y-2">
                    {(detail?.endpoints ?? []).map((ep) => {
                      const retired = ep.retiredAt !== null;
                      return (
                        <li
                          key={ep.id}
                          className={cn(
                            'flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--crm-border)] p-2.5 text-xs',
                            retired && 'bg-[var(--crm-surface-2)]',
                          )}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <EndpointIcon kind={ep.kind} />
                              <span className="font-semibold break-all">{ep.valueRaw}</span>
                              {ep.isPrimary && !retired && (
                                <span
                                  className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                                  style={{ backgroundColor: 'var(--crm-primary-soft)', color: 'var(--crm-primary)' }}
                                >
                                  <Star size={10} aria-hidden="true" />
                                  Primary
                                </span>
                              )}
                              {retired && (
                                <span className="rounded-full border border-[var(--crm-border)] px-2 py-0.5 text-[10px]">
                                  Retired
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-[11px] text-[var(--crm-text-muted)]">
                              {ep.kind} · normalized: {ep.valueNorm} · source: {ep.source}
                            </p>
                          </div>

                          {!retired && !isArchivedPerson && (
                            <div className="flex items-center gap-1.5">
                              {!ep.isPrimary && (
                                <button
                                  type="button"
                                  disabled={isOffline || actionBusy}
                                  onClick={() => void handleSetPrimary(ep)}
                                  className="crm-btn-secondary !min-h-9 !px-2.5 !py-1 !text-xs"
                                >
                                  Set primary
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isOffline || actionBusy}
                                onClick={() => void handleRetire(ep)}
                                aria-label={`Retire ${ep.valueRaw}`}
                                className="crm-btn-danger !min-h-9 !px-2.5 !py-1 !text-xs"
                              >
                                <Trash2 size={13} aria-hidden="true" />
                                <span>Retire</span>
                              </button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                    {(detail?.endpoints.length ?? 0) === 0 && (
                      <li className="text-xs text-[var(--crm-text-muted)]">No endpoints registered yet.</li>
                    )}
                  </ul>

                  <form onSubmit={(e) => void handleAddEndpoint(e)} className="space-y-2 border-t border-[var(--crm-border)] pt-3">
                    <p className="text-xs font-semibold">Add endpoint</p>
                    <div className="grid gap-2 sm:grid-cols-[120px_1fr]">
                      <select
                        aria-label="Endpoint kind"
                        className="crm-select !min-h-10 !text-xs"
                        value={epKind}
                        onChange={(e) => setEpKind(e.target.value as CrmEndpointKind)}
                      >
                        {CRM_ENDPOINT_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {k}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        aria-label="Endpoint value"
                        className="crm-input !min-h-10 !text-xs"
                        placeholder={epKind === 'email' ? 'name@example.org' : epKind === 'whatsapp' || epKind === 'phone' ? '+91 98xxxxxx12' : '@handle'}
                        value={epValue}
                        onChange={(e) => setEpValue(e.target.value)}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-1.5 text-xs">
                        <input type="checkbox" checked={epPrimary} onChange={(e) => setEpPrimary(e.target.checked)} />
                        <span>Make primary for {epKind}</span>
                      </label>
                      <button
                        type="submit"
                        disabled={isArchivedPerson || isOffline || actionBusy || !epValue.trim()}
                        className="crm-btn-primary !min-h-10 !px-3 !text-xs"
                      >
                        <Plus size={14} aria-hidden="true" />
                        <span>Add endpoint</span>
                      </button>
                    </div>
                  </form>
                </section>

                <section className="space-y-3 border-t border-[var(--crm-border)] pt-4">
                  <h3 className="crm-label">
                    Consent ledger (append-only)
                  </h3>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {(detail?.latestConsents ?? []).map((c: CrmConsentDto) => (
                      <div key={c.id} className="rounded-lg border border-[var(--crm-border)] p-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">
                            {c.channel} · {c.scope}
                          </span>
                          <span
                            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                            style={{
                              backgroundColor: c.status === 'granted' ? 'var(--crm-ok-bg)' : 'var(--crm-err-bg)',
                              color: c.status === 'granted' ? 'var(--crm-ok-text)' : 'var(--crm-err-text)',
                            }}
                          >
                            {c.status === 'granted' ? <Check size={11} aria-hidden="true" /> : <AlertTriangle size={11} aria-hidden="true" />}
                            <span>{c.status}</span>
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-[var(--crm-text-muted)]">
                          Source: {c.source}{c.evidenceRef ? ` · ${c.evidenceRef}` : ''}
                        </p>
                      </div>
                    ))}
                  </div>

                  <form onSubmit={(e) => void handleRecordConsent(e)} className="space-y-2 border-t border-[var(--crm-border)] pt-3">
                    <p className="text-xs font-semibold flex items-center gap-1.5">
                      <ShieldCheck size={14} aria-hidden="true" />
                      <span>Record consent change</span>
                    </p>
                    <div className="grid gap-2 sm:grid-cols-3">
                      <select
                        aria-label="Consent channel"
                        className="crm-select !min-h-10 !text-xs"
                        value={cChannel}
                        onChange={(e) => setCChannel(e.target.value as CrmConsentChannel)}
                      >
                        {CRM_CONSENT_CHANNELS.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                      <select
                        aria-label="Consent scope"
                        className="crm-select !min-h-10 !text-xs"
                        value={cScope}
                        onChange={(e) => setCScope(e.target.value as CrmConsentScope)}
                      >
                        {CRM_CONSENT_SCOPES.map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                      <select
                        aria-label="Consent status"
                        className="crm-select !min-h-10 !text-xs"
                        value={cStatus}
                        onChange={(e) => setCStatus(e.target.value as 'granted' | 'withdrawn')}
                      >
                        <option value="granted">granted</option>
                        <option value="withdrawn">withdrawn</option>
                      </select>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        type="text"
                        aria-label="Consent source"
                        placeholder="Source (e.g. website_form, whatsapp_optout)"
                        className="crm-input !min-h-10 !text-xs"
                        value={cSource}
                        onChange={(e) => setCSource(e.target.value)}
                      />
                      <input
                        type="text"
                        aria-label="Consent evidence reference"
                        placeholder="Evidence ref (optional)"
                        className="crm-input !min-h-10 !text-xs"
                        value={cEvidence}
                        onChange={(e) => setCEvidence(e.target.value)}
                      />
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={isArchivedPerson || isOffline || actionBusy || !cSource.trim()}
                        className="crm-btn-primary !min-h-10 !px-3 !text-xs"
                      >
                        Record consent
                      </button>
                    </div>
                  </form>
                </section>
              </>
            )}
          </div>
        ) : tab === 'affiliations' ? (
          <div className="space-y-4">
            <h3 className="text-xs font-semibold text-[var(--crm-text-muted)] flex items-center gap-1.5">
              <Users size={13} aria-hidden="true" />
              <span>{entityKind === 'person' ? 'Organisations' : 'Affiliated people'}</span>
            </h3>
            <ul className="space-y-2">
              {directWorksIds.map((pid) => {
                const peer = tasks.find((t) => t.id === pid);
                return (
                  <li key={pid} className="flex items-center justify-between gap-2 rounded-lg border border-[var(--crm-border)] p-2.5 text-xs">
                    <span className="font-semibold">{recordTitle(peer)}</span>
                    {entityKind === 'person' && (
                      <button
                        type="button"
                        onClick={() => void unlinkEnds(record.id, pid, 'relation', 'f_works')}
                        className="crm-btn-secondary !min-h-8 !px-2 !py-1 !text-xs"
                      >
                        Remove
                      </button>
                    )}
                  </li>
                );
              })}
              {links
                .filter(
                  (l) =>
                    !l.deleted &&
                    l.kind === 'relation' &&
                    ((entityKind === 'person' && l.fieldId === 'f_person' && l.toId === record.id) ||
                      (entityKind === 'organisation' && l.fieldId === 'f_org' && l.toId === record.id)),
                )
                .map((affLink) => {
                  const affRec = tasks.find((t) => t.id === affLink.fromId);
                  if (!affRec || affRec.deleted) return null;
                  return (
                    <li key={affRec.id} className="rounded-lg border border-[var(--crm-border)] p-2.5 text-xs">
                      <p className="font-semibold">{recordTitle(affRec)}</p>
                      {typeof affRec.p_f_role === 'string' && affRec.p_f_role && (
                        <p className="text-[var(--crm-text-muted)]">Role: {affRec.p_f_role}</p>
                      )}
                    </li>
                  );
                })}
            </ul>

            <form onSubmit={(e) => void addQuickAffiliation(e)} className="space-y-2 border-t border-[var(--crm-border)] pt-3">
              <p className="text-xs font-semibold">Link {entityKind === 'person' ? 'organisation' : 'person'}</p>
              <select
                aria-label={entityKind === 'person' ? 'Select organisation' : 'Select person'}
                className="crm-select !min-h-10 !text-xs"
                value={affPeerId}
                onChange={(e) => setAffPeerId(e.target.value)}
              >
                <option value="">Choose…</option>
                {peerOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {recordTitle(p)}
                  </option>
                ))}
              </select>
              {affificationsAvailable() && (
                <input
                  type="text"
                  aria-label="Affiliation role"
                  placeholder="Role (e.g. Coordinator, Founder)"
                  className="crm-input !min-h-10 !text-xs"
                  value={affRole}
                  onChange={(e) => setAffRole(e.target.value)}
                />
              )}
              <button type="submit" disabled={isArchivedPerson || !affPeerId} className="crm-btn-secondary !min-h-10 !text-xs">
                <Plus size={14} aria-hidden="true" />
                <span>Add affiliation</span>
              </button>
            </form>
          </div>
        ) : (
          renderTimeline ? (
            renderTimeline(record.id)
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--crm-text)]">
                  <History size={14} aria-hidden="true" />
                  <span>Relationship timeline</span>
                </div>
                <button
                  type="button"
                  disabled={tlLoading || isOffline}
                  onClick={() => void loadTimeline()}
                  className="crm-btn-secondary !min-h-8 !px-2.5 !py-1 !text-xs"
                >
                  <RefreshCw size={12} aria-hidden="true" className={tlLoading ? 'animate-spin' : ''} />
                  <span>Refresh</span>
                </button>
              </div>
              {isOffline && (
                <p className="rounded-lg border border-[var(--crm-warn-border)] bg-[var(--crm-warn-bg)] px-3 py-2 text-xs text-[var(--crm-warn-text)]">
                  Offline: live server timeline entries are unavailable until reconnected.
                </p>
              )}
              {tlItems.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label className="flex min-w-0 flex-wrap items-center gap-2">
                    <span>Activity type</span>
                    <select value={timelineKind} onChange={(e) => setTimelineKind(e.target.value)} className="crm-select !w-auto min-h-11">
                      <option value="">All types</option>
                      {timelineKinds.map((kind) => (
                        <option key={kind} value={kind}>{kind.replaceAll('_', ' ')}</option>
                      ))}
                    </select>
                  </label>
                  <span role="status" className="text-[var(--crm-text-muted)]">{visibleTimeline.length} of {tlItems.length} loaded</span>
                </div>
              )}
              {tlPartial && (
                <p className="rounded-lg border border-[var(--crm-border)] bg-[var(--crm-bg)] px-3 py-2 text-[11px] text-[var(--crm-text-muted)]">
                  Showing bounded recent history (older or inaccessible items omitted).
                </p>
              )}
              {tlError && (
                <p role="alert" className="text-xs text-[var(--crm-err-text)]">
                  {tlError}
                </p>
              )}
              {tlLoading && tlItems.length === 0 ? (
                <p className="text-xs text-[var(--crm-text-muted)]">Loading timeline…</p>
              ) : tlItems.length === 0 ? (
                <p className="rounded-lg border border-[var(--crm-border)] bg-[var(--crm-bg)] p-4 text-xs text-[var(--crm-text-muted)]">
                  No timeline entries yet. Linked submissions, applications, activities, approvals, consents, and conversations appear here chronologically.
                </p>
              ) : (
                <ul className="space-y-2">
                  {visibleTimeline.map((item) => (
                    <li
                      key={item.id}
                      className="border-t border-[var(--crm-border)] pt-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="rounded-full bg-[var(--crm-surface-2)] px-2 py-0.5 inline-block text-xs font-medium first-letter:uppercase text-[var(--crm-text-muted)]">
                          {item.kind.replace(/_/g, ' ')}
                        </span>
                        <time
                          dateTime={item.ts > 0 ? new Date(item.ts).toISOString() : undefined}
                          className="crm-tabular text-[11px] text-[var(--crm-text-muted)]"
                        >
                          {item.ts > 0 ? new Date(item.ts).toLocaleString() : ''}
                        </time>
                      </div>
                      <p className="mt-1 font-semibold text-[var(--crm-text)]">{item.title}</p>
                      {item.subtitle && (
                        <p className="mt-0.5 text-[var(--crm-text-muted)]">{item.subtitle}</p>
                      )}
                      {item.linkToRecordId && item.boardId && (
                        <Link
                          to={`/boards/${item.boardId}/tasks/${item.linkToRecordId}`}
                          className="mt-1.5 inline-flex items-center gap-1 font-medium text-[var(--crm-primary)] hover:underline"
                        >
                          <ExternalLink size={11} aria-hidden="true" />
                          <span>Open in Workspace</span>
                        </Link>
                      )}
                      {item.kind === 'conversation' && item.conversationId && (
                        <Link to={`/crm/conversations/${encodeURIComponent(item.conversationId)}`} className="crm-link inline-flex min-h-11 items-center">Open conversation</Link>
                      )}
                      {item.kind === 'booking' && (
                        <Link
                          to={typeof item.meta?.editionId === 'string' && typeof item.meta.bookingId === 'string'
                            ? `/crm/bookings/${encodeURIComponent(item.meta.editionId)}?booking=${encodeURIComponent(item.meta.bookingId)}`
                            : '/crm/bookings'}
                          className="mt-1.5 inline-flex items-center gap-1 font-medium text-[var(--crm-primary)] hover:underline"
                        >
                          <span>Open in Bookings</span>
                        </Link>
                      )}
                      {item.rebirthBooking && (
                        <Link
                          to={rebirthBookingPath(item.rebirthBooking.environment, item.rebirthBooking.externalId)}
                          className="mt-1 inline-flex min-h-11 items-center font-medium text-[var(--crm-primary)] hover:underline"
                        >
                          Open Rebirth booking in CRM
                        </Link>
                      )}
                      {item.kind === 'membership' && (
                        <Link
                          to="/crm/memberships"
                          className="mt-1.5 inline-flex items-center gap-1 font-medium text-[var(--crm-primary)] hover:underline"
                        >
                          <span>Open in Memberships</span>
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {tlNext && !isOffline && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    disabled={tlLoading}
                    onClick={() => void loadTimeline(tlNext)}
                    className="crm-btn-secondary !min-h-9 !text-xs"
                  >
                    {tlLoading ? 'Loading…' : 'Load older'}
                  </button>
                </div>
              )}
            </div>
          )
        )}
      </div>
    </div>
  );

  return (
    <>
      {layout === 'expanded' ? (
        <aside
          aria-label={`${noun} details`}
          className="w-[27rem] shrink-0 border-l border-[var(--crm-border)] bg-[var(--crm-surface)]"
        >
          {content}
        </aside>
      ) : (
        <Sheet onClose={onClose} label={`${noun}: ${recordTitle(record)}`}>
          {/* Sheet renders in a portal outside the CRM root; re-enter the CRM scope
              so its tokens, theme and control sizes apply. `contents` adds no box. */}
          <div data-app="crm" className="contents">
            {content}
          </div>
        </Sheet>
      )}
      {followUpOpen && activityTarget && (
        <AdaptiveDialog title={`Log activity for ${recordTitle(record)}`} onClose={() => setFollowUpOpen(false)}>
          <div data-app="crm">
            <QuickActivityComposer
              initialTarget={activityTarget}
              onCreated={() => {
                setFollowUpOpen(false);
                if (tab === 'timeline' && !isOffline && !renderTimeline) void loadTimeline();
              }}
              onCancel={() => setFollowUpOpen(false)}
            />
          </div>
        </AdaptiveDialog>
      )}
    </>
  );
}
