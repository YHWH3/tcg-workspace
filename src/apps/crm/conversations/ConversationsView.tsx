import { channelLabel } from '../../../../shared/crm/channelLabel';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  BellOff,
  Bot,
  CheckCircle2,
  Mail,
  Phone,
  Search,
  Users,
  Clock,
  Lock,
  MessageSquare,
  Plus,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  StickyNote,
  UserCheck,
} from 'lucide-react';
import { CRM_CHANNELS, type CrmChannel } from '../../../../shared/crm/capabilities';
import type { CrmStatus } from '../../../../shared/crm/contracts';
import {
  CONVERSATION_CHANNELS,
  CONVERSATION_STATES,
  type ConversationChannel,
  type ConversationDetailResponse,
  type ConversationFilter,
  type ConversationState,
  type ConversationsPageResponse,
  type CrmFactDto, findDraftScaffolding } from '../../../../shared/crm/conversations';
import { CRM_PROGRAMMES } from '../../../../shared/crm/programmes';
import { useLayoutMode } from '../../../core/mobile';
import { recordTitle } from '../../../core/records';
import { useStore } from '../../../core/store';
import { onlineStore } from '../../../core/sync/engine';
import { AdaptiveDialog, Sheet } from '../../../core/ui';
import { useUsers } from '../../../core/users';
import {
  addConversationNote,
  assignConversation,
  describeCommandError,
  fetchConversationDetail,
  fetchConversations,
  generateAiConversationDraft,
  generateCrmRequestId,
  linkConversationPerson,
  logManualConversation,
  resolveMessageReview,
  retryConversationMessage,
  saveConversationDraft,
  sendConversationMessage,
  setConversationState,
  simulateInboundConversation,
} from '../api';
import { useCrmDatabases } from '../hooks/useCrmDatabases';

export function ConversationsView(_props: { status: CrmStatus }) {
  const { conversationId } = useParams();
  const navigate = useNavigate();
  const layout = useLayoutMode();
  const isOffline = !useStore(onlineStore);
  const users = useUsers();
  const { peopleDb, tasks } = useCrmDatabases();
  const people = tasks.filter((t) => !t.deleted && peopleDb && t.boardId === peopleDb.id && !t.parentId);

  const [searchParams, setSearchParams] = useSearchParams();
  const filter = FILTER_ORDER.find((item) => item === searchParams.get('filter')) ?? 'all';
  const [listQuery, setListQuery] = useState('');
  const channelFilter = CONVERSATION_CHANNELS.find((item) => item === searchParams.get('channel')) ?? '';
  const listKey = `${filter}/${channelFilter}`;
  const [listResult, setListResult] = useState<{ key: string; data: ConversationsPageResponse } | null>(null);
  const listData = listResult?.key === listKey ? listResult.data : null;
  const [listError, setListError] = useState<string | null>(null);
  const listGeneration = useRef(0);
  const currentList = useRef(listKey);
  currentList.current = listKey;
  function updateFilter(key: 'filter' | 'channel', value: string) {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    setSearchParams(next, { replace: true });
  }
  const [listLoading, setListLoading] = useState(false);
  const [loadedDetail, setDetail] = useState<ConversationDetailResponse | null>(null);
  // Only ever show the thread the URL names. While another thread is loading, the previous
  // one must not stay on screen under the new address (it showed the wrong person's header,
  // messages and reply box for ~100-300 ms, and its typed reply stayed in the box).
  const detail = loadedDetail && loadedDetail.conversation.id === conversationId ? loadedDetail : null;
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Composer state
  const [composerMode, setComposerMode] = useState<'reply' | 'note'>('reply');
  const [draftText, setDraftText] = useState('');
  // Internal markers a draft is built with. Sending a reply that still carries them would show them to the supporter.
  const draftScaffolding = useMemo(() => (composerMode === 'reply' ? findDraftScaffolding(draftText) : []), [composerMode, draftText]);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [editingDraftId, setEditingDraftId] = useState<string | undefined>(undefined);
  const [aiMetaPreview, setAiMetaPreview] = useState<{
    citedFactIds: string[];
    unconfirmedItems: string[];
    staleFactWarnings: string[];
  } | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);

  // A reply belongs to one conversation. When the address changes, park what was typed under the
  // old conversation and load the new one's own text (or nothing) in the same render, so no frame
  // ever shows one person's reply in front of another person's name with Send enabled.
  const unsavedReplies = useRef(new Map<string, string>());
  const draftTextRef = useRef(draftText);
  draftTextRef.current = draftText;
  const latestConversationId = useRef(conversationId);
  latestConversationId.current = conversationId;
  const [composerFor, setComposerFor] = useState(conversationId);
  if (composerFor !== conversationId) {
    if (composerFor) {
      if (draftText.trim()) unsavedReplies.current.set(composerFor, draftText);
      else unsavedReplies.current.delete(composerFor);
    }
    setComposerFor(conversationId);
    setDraftText(conversationId ? (unsavedReplies.current.get(conversationId) ?? '') : '');
    setEditingDraftId(undefined);
    setAiMetaPreview(null);
    setSelectedTemplateId('');
    setError(null);
    setNotice(null);
  }

  // Manual log & simulate inbound dialogs
  const [logOpen, setLogOpen] = useState(false);
  const [logChannel, setLogChannel] = useState<ConversationChannel>('call');
  const [logPersonId, setLogPersonId] = useState('');
  const [logSubject, setLogSubject] = useState('');
  const [logBody, setLogBody] = useState('');

  const [simOpen, setSimOpen] = useState(false);
  const [simChannel, setSimChannel] = useState<CrmChannel>('whatsapp');
  const [simFrom, setSimFrom] = useState('');
  const [simProg, setSimProg] = useState('');
  const [simBody, setSimBody] = useState('');

  const [linkPersonId, setLinkPersonId] = useState('');

  const loadList = useCallback(async (cursor?: string) => {
    if (isOffline || currentList.current !== listKey) return;
    const generation = ++listGeneration.current;
    setListLoading(true);
    setListError(null);
    try {
      const res = await fetchConversations({ filter, channel: channelFilter || undefined, cursor });
      if (generation !== listGeneration.current) return;
      setListResult((previous) => {
        if (!cursor || previous?.key !== listKey) return { key: listKey, data: res };
        const items = new Map(previous.data.items.map((item) => [item.id, item]));
        for (const item of res.items) items.set(item.id, item);
        return { key: listKey, data: {
          ...res, items: [...items.values()], counts: previous.data.counts,
          partial: previous.data.partial || res.partial,
        } };
      });
    } catch (err) {
      if (generation !== listGeneration.current) return;
      setListResult(null);
      setListError(describeCommandError(err));
    } finally {
      if (generation === listGeneration.current) setListLoading(false);
    }
  }, [isOffline, listKey, filter, channelFilter]);

  const loadDetail = useCallback(async () => {
    if (!conversationId || isOffline) {
      setDetail(null);
      return;
    }
    const requested = conversationId;
    try {
      const res = await fetchConversationDetail(conversationId);
      // The person moved on to another thread while this one loaded: do not apply it.
      if (latestConversationId.current !== requested) return;
      setDetail(res);
      setLinkPersonId(res.conversation.personId ?? '');
      const lastDraft = [...res.messages].reverse().find((m) => m.status === 'draft');
      if (lastDraft) {
        // Keep what the person is typing; only fill an empty box from the saved draft.
        if (!draftTextRef.current.trim()) setDraftText(lastDraft.bodyText);
        setEditingDraftId(lastDraft.id);
        setAiMetaPreview(lastDraft.aiMetadata);
      } else {
        setEditingDraftId(undefined);
        setAiMetaPreview(null);
      }
    } catch (err) {
      if (latestConversationId.current === requested) setError(describeCommandError(err));
    }
  }, [conversationId, isOffline]);

  useEffect(() => {
    void loadList();
    return () => { listGeneration.current += 1; };
  }, [loadList]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const handleSendOrNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !draftText.trim() || busyAction || isOffline) return;
    if (composerMode === 'reply' && !detail.canSend) return;
    setBusyAction(true);
    setError(null);
    setNotice(null);
    try {
      if (composerMode === 'note') {
        const res = await addConversationNote(
          { conversationId: detail.conversation.id, bodyText: draftText.trim() },
          { requestId: generateCrmRequestId() },
        );
        if (res.ok) {
          setDraftText('');
          setEditingDraftId(undefined);
          setAiMetaPreview(null);
          setNotice('Internal team note saved (never sent).');
          await Promise.all([loadDetail(), loadList()]);
        } else {
          setError(describeCommandError(res));
        }
      } else {
        if (draftScaffolding.length > 0) {
          setError(`This reply still contains ${draftScaffolding.join(', ')}. Edit or remove ${draftScaffolding.length === 1 ? 'it' : 'them'} before sending.`);
          return;
        }
        const res = await sendConversationMessage(
          {
            conversationId: detail.conversation.id,
            messageId: editingDraftId,
            bodyText: draftText.trim(),
            ...(selectedTemplateId ? { templateId: selectedTemplateId } : {}),
            ...(detail.conversation.humanAgentEligible ? { useHumanAgentTag: true } : {}),
          },
          { requestId: generateCrmRequestId() },
        );
        if (res.ok) {
          setDraftText('');
          setSelectedTemplateId('');
          setEditingDraftId(undefined);
          setAiMetaPreview(null);
          setNotice(
            res.result.message.status === 'review_required'
              ? 'Provider outcome was ambiguous — moved to human review before any retry.'
              : res.result.message.status === 'queued'
                ? 'Queued for outbox delivery.'
                : `Sent (${res.result.receiptId}).`,
          );
          await Promise.all([loadDetail(), loadList()]);
        } else {
          setError(describeCommandError(res));
        }
      }
    } catch (err) {
      setError(describeCommandError(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveDraft = async () => {
    if (!detail || !draftText.trim() || busyAction || isOffline) return;
    setBusyAction(true);
    setError(null);
    try {
      const res = await saveConversationDraft(
        { conversationId: detail.conversation.id, messageId: editingDraftId, bodyText: draftText.trim() },
        { requestId: generateCrmRequestId() },
      );
      if (res.ok) {
        setEditingDraftId(res.result.message.id);
        setNotice('Saved draft for review.');
        await loadDetail();
      } else {
        setError(describeCommandError(res));
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleGenerateAiDraft = async () => {
    if (!detail || busyAction || isOffline) return;
    setBusyAction(true);
    setError(null);
    setComposerMode('reply');
    try {
      const res = await generateAiConversationDraft(
        { conversationId: detail.conversation.id },
        { requestId: generateCrmRequestId() },
      );
      if (res.ok) {
        setDraftText(res.result.message.bodyText);
        setEditingDraftId(res.result.message.id);
        setAiMetaPreview({
          citedFactIds: res.result.citedFactIds,
          unconfirmedItems: res.result.unconfirmedItems,
          staleFactWarnings: res.result.staleFactWarnings,
        });
        setNotice(`Generated grounded draft citing ${res.result.citedFactIds.length} verified fact(s). Review before sending.`);
        await loadDetail();
      } else {
        setError(describeCommandError(res));
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleLogManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isOffline || busyAction || !logSubject.trim() || !logBody.trim()) return;
    setBusyAction(true);
    setError(null);
    try {
      const res = await logManualConversation(
        {
          channel: logChannel,
          personId: logPersonId || null,
          subject: logSubject.trim(),
          direction: 'inbound',
          bodyText: logBody.trim(),
        },
        { requestId: generateCrmRequestId() },
      );
      if (res.ok) {
        setLogOpen(false);
        setLogSubject('');
        setLogBody('');
        await loadList();
        navigate(`/crm/conversations/${res.result.conversation.id}`);
      } else {
        setError(describeCommandError(res));
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleSimulateInbound = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isOffline || busyAction || !simFrom.trim() || !simBody.trim()) return;
    setBusyAction(true);
    setError(null);
    try {
      const res = await simulateInboundConversation(
        {
          channel: simChannel,
          externalEventId: `sim_ev_${Date.now()}`,
          fromValue: simFrom.trim(),
          programmeSlug: simProg || null,
          bodyText: simBody.trim(),
        },
        { requestId: generateCrmRequestId() },
      );
      if (res.ok) {
        setSimOpen(false);
        setSimFrom('');
        setSimBody('');
        await loadList();
        navigate(`/crm/conversations/${res.result.conversationId}`);
      } else {
        setError(describeCommandError(res));
      }
    } finally {
      setBusyAction(false);
    }
  };

  const isCompact = layout === 'compact';
  const showListPane = !isCompact || !conversationId;
  const showThreadPane = !isCompact || Boolean(conversationId);

  const contextBody = detail ? (
    <div className="divide-y divide-[var(--crm-border)] text-xs">
      <div className="space-y-2 p-4">
        <p className="crm-label">Person</p>
        {detail.conversation.personName ? (
          <Link to={`/crm/people/${detail.conversation.personId}`} className="inline-flex items-center gap-1.5 text-[13px] font-medium hover:underline">
            <UserCheck size={13} aria-hidden="true" />
            <span>{detail.conversation.personName}</span>
          </Link>
        ) : (
          <p className="text-[var(--crm-warn-text)]">Unmatched sender — link to a canonical Person record below.</p>
        )}
        <div className="flex items-center gap-2 pt-1">
          <select
            aria-label="Link person"
            className="crm-select !text-xs flex-1"
            value={linkPersonId}
            onChange={(e) => setLinkPersonId(e.target.value)}
          >
            <option value="">Choose person…</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {recordTitle(p)}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!linkPersonId || isOffline || busyAction}
            onClick={() =>
              void linkConversationPerson(
                { conversationId: detail.conversation.id, personId: linkPersonId, expectedRev: detail.conversation.rev },
                { requestId: generateCrmRequestId() },
              ).then(() => Promise.all([loadDetail(), loadList()]))
            }
            className="crm-btn-secondary !px-2.5 !py-1 !text-xs"
          >
            Link
          </button>
        </div>
      </div>

      <div className="space-y-1.5 p-4">
        <p className="crm-label">Channel and consent</p>
        <p>
          Consent: <strong className="capitalize">{detail.consentStatus}</strong>
        </p>
        <p>
          Messaging window:{' '}
          <strong className={detail.conversation.windowOpen ? 'text-[var(--crm-ok-text)]' : 'text-[var(--crm-err-text)]'}>
            {detail.conversation.windowOpen ? 'Open' : 'Closed (24h window expired)'}
          </strong>
        </p>
        {detail.personEndpoints.length > 0 && (
          <ul className="space-y-1 pt-1">
            {detail.personEndpoints.map((ep) => (
              <li key={ep.id} className="font-mono text-[11px] text-[var(--crm-text-muted)]">
                {ep.kind}: {ep.valueNorm}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2 p-4">
        <div className="flex items-center justify-between gap-2">
          <p className="crm-label">Verified facts ({detail.verifiedFacts.length})</p>
          <Link to="/crm/settings/facts" className="crm-link">
            Manage
          </Link>
        </div>
        {detail.staleFacts.length > 0 && (
          <p className="rounded border border-[var(--crm-warn-border)] bg-[var(--crm-warn-bg)] px-2 py-1.5 text-[11px] text-[var(--crm-warn-text)]">
            {detail.staleFacts.length} stale fact(s) excluded from AI drafts.
          </p>
        )}
        {detail.verifiedFacts.length === 0 ? (
          <p className="text-[var(--crm-text-muted)]">No verified facts for this scope yet.</p>
        ) : (
          <ul className="space-y-1.5">
            {detail.verifiedFacts.slice(0, 5).map((f: CrmFactDto) => (
              <li key={f.id} className="border-l-2 border-[var(--crm-border-strong)] py-0.5 pl-2.5">
                <p className="font-medium">{f.title}</p>
                <p className="mt-0.5 text-[var(--crm-text-muted)]">{f.statement}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  ) : null;

  const q = listQuery.trim().toLowerCase();
  const visibleItems = (listData?.items ?? []).filter(
    (c) => !q || [c.subject, c.personName ?? '', c.lastSender ?? '', c.preview ?? '', c.assigneeName ?? ''].some((v) => v.toLowerCase().includes(q)),
  );

  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden">
      {showListPane && (
        <aside className="flex w-full shrink-0 flex-col border-r border-[var(--crm-border)] bg-[var(--crm-surface)] md:w-[22rem]">
          <div className="space-y-3 px-4 pb-0 pt-4">
            <div className="flex items-center justify-between gap-2">
              <h1 className="text-[15px] font-semibold tracking-tight">Conversations</h1>
              <div className="flex items-center gap-0.5">
                {listData?.simulatedMode && (
                  <button type="button" onClick={() => setSimOpen(true)} disabled={isOffline} className="crm-btn-secondary !min-h-7 !px-2 !text-xs">
                    Simulate
                  </button>
                )}
                <Link to="/crm/settings/channels" className="crm-icon-btn" title="Channels" aria-label="Channels">
                  <Radio size={14} aria-hidden="true" />
                </Link>
                <button type="button" onClick={() => void loadList()} disabled={isOffline || listLoading} className="crm-icon-btn" aria-label="Refresh conversations">
                  <RefreshCw size={14} aria-hidden="true" className={listLoading ? 'animate-spin' : ''} />
                </button>
                <button type="button" onClick={() => setLogOpen(true)} disabled={isOffline} className="crm-btn-primary !min-h-7 !px-2 !text-xs">
                  <Plus size={13} aria-hidden="true" />
                  <span>Log</span>
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <label className="relative min-w-0 flex-1">
                <span className="sr-only">Search conversations</span>
                <Search size={13} aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--crm-text-subtle)]" />
                <input
                  type="search"
                  value={listQuery}
                  onChange={(e) => setListQuery(e.target.value)}
                  placeholder="Search"
                  className="crm-input !pl-7"
                />
              </label>
              <select
                aria-label="Filter by channel"
                className="crm-select !w-auto !text-xs"
                value={channelFilter}
                onChange={(e) => updateFilter('channel', e.target.value)}
              >
                <option value="">All channels</option>
                {CONVERSATION_CHANNELS.map((c) => (
                  <option key={c} value={c}>
                    {channelLabel(c)}
                  </option>
                ))}
              </select>
            </div>

            <div className="crm-tabs -mx-4 !gap-3.5 px-4" role="tablist" aria-label="Conversation filters">
              {FILTER_ORDER.map((f) => {
                const count = listData?.counts[f];
                const active = filter === f;
                return (
                  <button key={f} type="button" role="tab" aria-selected={active} onClick={() => updateFilter('filter', f)} className="crm-tab">
                    {FILTER_LABELS[f]}
                    {count !== undefined && count > 0 && <span className="crm-count">{count}</span>}
                  </button>
                );
              })}
            </div>
          </div>

          <div role="region" aria-label="Conversation threads" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto">
            {listError && <p role="alert" className="p-4 text-xs text-[var(--crm-err-text)]">{listError}</p>}
            {filter === 'notifications' && (
              <p className="border-b border-[var(--crm-border)] px-4 py-2 text-xs text-[var(--crm-text-muted)]">
                Automated mail (sign-in alerts, receipts, provider notices). Still open, never hidden; reassign or close as usual.
              </p>
            )}
            {/* `listLoading` starts false, so the first paint used to claim "Nothing here" before
                the first fetch had even begun. No data and no verdict yet means loading. */}
            {!listData && isOffline ? (
              <p role="status" className="p-4 text-xs">Connect to load conversations.</p>
            ) : !listData && listError ? null : !listData ? (
              <div className="space-y-px p-2" aria-hidden="true">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="crm-skeleton h-16 w-full" />
                ))}
              </div>
            ) : !visibleItems.length ? (
              <div className="px-6 py-12 text-center">
                <p className="text-[13px] font-medium">
                  {listData.next || listData.partial ? 'No matches in the loaded conversations' :
                    listQuery ? 'No matches' : filter === 'needs_reply' ? 'No replies pending' : 'No conversations here'}
                </p>
              </div>
            ) : (
              <ul>
                {visibleItems.map((c) => {
                  const active = conversationId === c.id;
                  const who = c.personName ?? c.lastSender ?? 'Unmatched contact';
                  const unread = c.unreadCount > 0 && c.state === 'open';
                  return (
                    <li key={c.id}>
                      <Link
                        to={{ pathname: `/crm/conversations/${c.id}`, search: searchParams.toString() }}
                        aria-current={active ? 'page' : undefined}
                        className={`relative flex gap-3 border-b border-[var(--crm-border)] px-4 py-3 transition-colors hover:bg-[var(--crm-surface-2)] ${
                          active ? 'bg-[var(--crm-surface-2)] before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-[var(--crm-text)]' : ''
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                            c.triage === 'notification'
                              ? 'bg-[var(--crm-surface-2)] text-[var(--crm-text-subtle)]'
                              : 'bg-[color-mix(in_srgb,var(--crm-text)_8%,transparent)] text-[var(--crm-text)]'
                          }`}
                        >
                          {c.triage === 'notification' ? <BellOff size={13} /> : c.personName ? initials(c.personName) : <ChannelIcon channel={c.channel} />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline justify-between gap-2">
                            <span className={`truncate text-[13px] ${unread ? 'font-semibold' : 'font-medium'} ${c.personName ? '' : 'text-[var(--crm-text-muted)]'}`}>
                              {who}
                            </span>
                            <time dateTime={new Date(c.lastMessageAt).toISOString()} className="shrink-0 text-[11px] tabular-nums text-[var(--crm-text-subtle)]">
                              {shortTime(c.lastMessageAt)}
                            </time>
                          </span>
                          <span className={`block truncate text-[13px] ${unread ? 'text-[var(--crm-text)]' : 'text-[var(--crm-text-muted)]'}`}>{c.subject}</span>
                          {c.preview && <span className="block truncate text-xs text-[var(--crm-text-subtle)]">{c.preview}</span>}
                          <span className="mt-1.5 flex flex-wrap items-center gap-1">
                            <span className="crm-chip">
                              <ChannelIcon channel={c.channel} />
                              {channelLabel(c.channel)}
                            </span>
                            {filter === 'needs_reply' && c.lastInboundAt !== null && (
                              <span className="crm-chip">
                                <Clock size={11} aria-hidden="true" />
                                <time dateTime={new Date(c.lastInboundAt).toISOString()}>
                                  Waiting since {new Date(c.lastInboundAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                                </time>
                              </span>
                            )}
                            {c.triage === 'notification' && <span className="crm-chip" title={c.triageReason}>Automated</span>}
                            {c.triage === 'uncertain' && <span className="crm-chip" data-tone="warn" title={c.triageReason}>Check: may be automated</span>}
                            {!c.personId && c.triage !== 'notification' && <span className="crm-chip" data-tone="warn">Unmatched</span>}
                            {c.state !== 'open' && <span className="crm-chip">{c.state}</span>}
                            {c.assigneeName ? (
                              <span className="crm-chip" title={`Assigned to ${c.assigneeName}`}>
                                <UserCheck size={11} aria-hidden="true" />
                                {c.assigneeName.split(/\s+/)[0]}
                              </span>
                            ) : c.state === 'open' && c.triage !== 'notification' ? (
                              <span className="crm-chip" data-tone="info">Unassigned</span>
                            ) : null}
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
            {listData?.next && (
              <button type="button" className="crm-btn-secondary m-3 min-h-11" disabled={listLoading || isOffline}
                onClick={() => void loadList(listData.next ?? undefined)}>
                {listLoading ? 'Loading…' : 'Load more conversations'}
              </button>
            )}
            {listData?.partial && (
              <p role="status" className="px-4 py-2 text-xs text-[var(--crm-text-muted)]">
                Counts cover part of the conversation history.
              </p>
            )}
          </div>
        </aside>
      )}

      {showThreadPane && (
        <section className="flex min-w-0 flex-1 flex-col bg-[var(--crm-surface)]">
          {!conversationId ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center text-xs text-[var(--crm-text-muted)]">
              <MessageSquare size={28} aria-hidden="true" className="mb-2 opacity-60" />
              <p className="text-sm font-semibold text-[var(--crm-text)]">Select a conversation</p>
              <p className="mt-1 max-w-sm">
                Inbound messages are data from external contacts. Only humans can click Send in the CRM UI.
              </p>
            </div>
          ) : !detail && !error && !isOffline ? (
            <div role="status" aria-busy="true" className="p-6 text-xs text-[var(--crm-text-muted)]">Loading thread…</div>
          ) : detail ? (
            <div className="flex min-h-0 flex-1 overflow-hidden">
              <div className="flex min-w-0 flex-1 flex-col">
                {/* Thread header */}
                <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--crm-border)] bg-[var(--crm-surface)] px-5 py-3 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    {isCompact && (
                      <Link to={{ pathname: '/crm/conversations', search: searchParams.toString() }} className="crm-btn-secondary !text-xs">
                        Back
                      </Link>
                    )}
                    <div className="min-w-0">
                      <h2 className="truncate text-[15px] font-semibold tracking-tight">{detail.conversation.subject}</h2>
                      <p className="truncate text-[var(--crm-text-muted)]">
                        {channelLabel(detail.conversation.channel)} ·{' '}
                        {detail.conversation.humanAgentEligible
                          ? '7d Human Agent window'
                          : detail.conversation.windowOpen
                            ? 'Window open'
                            : detail.conversation.requiresTemplate
                              ? '24h window closed (approved template required)'
                              : 'Window closed'}
                        {detail.channelAccountMode ? ` · ${detail.channelAccountMode}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      aria-label="Conversation state"
                      className="crm-select !w-auto !text-xs capitalize"
                      value={detail.conversation.state}
                      disabled={isOffline}
                      onChange={(e) =>
                        void setConversationState(
                          {
                            conversationId: detail.conversation.id,
                            state: e.target.value as ConversationState,
                            expectedRev: detail.conversation.rev,
                          },
                          { requestId: generateCrmRequestId() },
                        ).then(() => Promise.all([loadDetail(), loadList()]))
                      }
                    >
                      {CONVERSATION_STATES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Assign teammate"
                      className="crm-select !w-auto !text-xs"
                      value={detail.conversation.assigneeId ?? ''}
                      disabled={isOffline}
                      onChange={(e) =>
                        void assignConversation(
                          {
                            conversationId: detail.conversation.id,
                            assigneeId: e.target.value || null,
                            expectedRev: detail.conversation.rev,
                          },
                          { requestId: generateCrmRequestId() },
                        ).then(() => Promise.all([loadDetail(), loadList()]))
                      }
                    >
                      <option value="">Unassigned</option>
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                    {layout !== 'expanded' && (
                      <button
                        type="button"
                        onClick={() => setContextOpen(true)}
                        className="crm-btn-secondary !px-2.5 !py-1 !text-xs"
                      >
                        Context
                      </button>
                    )}
                  </div>
                </header>

                {error && (
                  <div role="alert" className="m-3 rounded-lg border px-3 py-2 text-xs" style={{ backgroundColor: 'var(--crm-err-bg)', color: 'var(--crm-err-text)', borderColor: 'var(--crm-err-border)' }}>
                    {error}
                  </div>
                )}
                {notice && (
                  <div role="status" className="mx-3 mt-3 flex items-center gap-2 rounded-lg border px-3 py-2 text-xs" style={{ backgroundColor: 'var(--crm-ok-bg)', color: 'var(--crm-ok-text)', borderColor: 'var(--crm-ok-border)' }}>
                    <CheckCircle2 size={14} aria-hidden="true" />
                    <span>{notice}</span>
                  </div>
                )}

                {/* Messages stream */}
                <div
                  role="region"
                  aria-label="Conversation messages"
                  tabIndex={0}
                  className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-5"
                >
                  {detail.earlierMessages && <p className="text-xs text-[var(--crm-text-muted)]">Showing the latest 200 messages.</p>}
                  {detail.messages.map((m) => {
                    const isNote = m.direction === 'note';
                    const isDraft = m.status === 'draft';
                    const isInbound = m.direction === 'inbound';
                    return (
                      <article
                        key={m.id}
                        className={`max-w-2xl rounded-lg px-3.5 py-3 text-xs ${
                          isNote
                            ? 'border border-[var(--crm-warn-border)] bg-[var(--crm-warn-bg)] text-[var(--crm-warn-text)]'
                            : isDraft
                              ? 'ml-auto border border-dashed border-[var(--crm-border-strong)] bg-[var(--crm-surface)]'
                              : isInbound
                                ? 'border border-[var(--crm-border)] bg-[var(--crm-surface)]'
                                : 'ml-auto bg-[var(--crm-surface-2)]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-[var(--crm-text-muted)]">
                          <span className="inline-flex items-center gap-1">
                            {isNote ? <StickyNote size={12} aria-hidden="true" /> : isDraft ? <Bot size={12} aria-hidden="true" /> : null}
                            <span>
                              {isNote
                                ? 'Internal team note (not sent)'
                                : isDraft
                                  ? 'Draft (not sent)'
                                  : isInbound
                                    ? (detail.conversation.personName ?? m.senderEndpoint ?? channelLabel(m.channel))
                                    : `Sent by ${m.authorName ?? 'team'} · ${m.status}`}
                            </span>
                          </span>
                          <time
                            dateTime={new Date(m.createdAt).toISOString()}
                            className={isNote ? 'crm-tabular text-[var(--crm-warn-text)]' : 'crm-tabular text-[var(--crm-text-muted)]'}
                          >
                            {new Date(m.createdAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
                          </time>
                        </div>
                        <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-[var(--crm-text)]">
                          {m.bodyText}
                        </p>
                        {m.messageTag && (
                          <p className="mt-1 text-[11px] font-medium text-[var(--crm-primary)]">
                            Tag: {m.messageTag}
                          </p>
                        )}
                        {m.inReplyTo && (
                          <p className="mt-1 truncate text-[10px] text-[var(--crm-text-muted)]">
                            In-Reply-To: {m.inReplyTo}
                          </p>
                        )}
                        {m.aiMetadata && m.aiMetadata.citedFactIds.length > 0 && (
                          <p className="mt-1.5 text-[11px] text-[var(--crm-text-muted)]">
                            Cited verified facts: {m.aiMetadata.citedFactIds.join(', ')}
                          </p>
                        )}
                        {m.status === 'review_required' && detail.canSend && (
                          <div
                            className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded border px-2.5 py-2 text-[11px]"
                            style={{
                              backgroundColor: 'var(--crm-warn-bg)',
                              color: 'var(--crm-warn-text)',
                              borderColor: 'var(--crm-warn-border)',
                            }}
                          >
                            <span className="inline-flex items-center gap-1 font-semibold">
                              <ShieldAlert size={12} aria-hidden="true" />
                              <span>Ambiguous delivery — confirm before retrying</span>
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                disabled={isOffline || busyAction}
                                onClick={() =>
                                  void resolveMessageReview(
                                    { messageId: m.id, resolution: 'confirm_sent' },
                                    { requestId: generateCrmRequestId() },
                                  ).then(() => loadDetail())
                                }
                                className="crm-btn-primary !min-h-8 !px-2 !py-1 !text-[11px]"
                              >
                                Confirm sent
                              </button>
                              <button
                                type="button"
                                disabled={isOffline || busyAction}
                                onClick={() =>
                                  void resolveMessageReview(
                                    { messageId: m.id, resolution: 'mark_failed' },
                                    { requestId: generateCrmRequestId() },
                                  ).then(() => loadDetail())
                                }
                                className="crm-btn-secondary !min-h-8 !px-2 !py-1 !text-[11px]"
                              >
                                Mark failed
                              </button>
                            </div>
                          </div>
                        )}
                        {m.status === 'failed' && detail.canSend && (
                          <button
                            type="button"
                            disabled={isOffline || busyAction}
                            onClick={() =>
                              void retryConversationMessage(
                                { messageId: m.id },
                                { requestId: generateCrmRequestId() },
                              ).then(() => loadDetail())
                            }
                            className="crm-btn-secondary !mt-2 !min-h-8 !text-xs"
                          >
                            <RefreshCw size={12} aria-hidden="true" />
                            <span>Retry send</span>
                          </button>
                        )}
                      </article>
                    );
                  })}
                </div>

                {/* Sticky keyboard-safe composer */}
                <form
                  onSubmit={(e) => void handleSendOrNote(e)}
                  className="shrink-0 space-y-2 border-t border-[var(--crm-border)] bg-[var(--crm-surface)] px-5 py-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div role="tablist" aria-label="Composer mode" className="flex items-center gap-0.5 rounded-md bg-[var(--crm-surface-2)] p-0.5 text-xs">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={composerMode === 'reply'}
                        onClick={() => setComposerMode('reply')}
                        className={`min-h-7 rounded px-2.5 py-1 font-medium ${
                          composerMode === 'reply'
                            ? 'bg-[var(--crm-surface)] text-[var(--crm-text)] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                            : 'text-[var(--crm-text-muted)]'
                        }`}
                      >
                        Reply ({channelLabel(detail.conversation.channel)})
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={composerMode === 'note'}
                        onClick={() => setComposerMode('note')}
                        className={`min-h-7 rounded px-2.5 py-1 font-medium ${
                          composerMode === 'note'
                            ? 'bg-[var(--crm-warn-bg)] text-[var(--crm-warn-text)]'
                            : 'text-[var(--crm-text-muted)]'
                        }`}
                      >
                        Internal note
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={isOffline || busyAction}
                      onClick={() => void handleGenerateAiDraft()}
                      className="crm-btn-secondary !text-xs"
                    >
                      <Sparkles size={13} aria-hidden="true" />
                      <span>Draft with AI</span>
                    </button>
                  </div>

                  {/* While the draft still carries its own "To be confirmed" list, the warning below already says so;
                      showing this box as well only made the composer taller (on a phone it pushed Save and Send under the bottom bar). */}
                  {aiMetaPreview && aiMetaPreview.unconfirmedItems.length > 0 && !draftScaffolding.some((label) => label.includes('To be confirmed')) && (
                    <div className="rounded border border-[var(--crm-warn-border)] bg-[var(--crm-warn-bg)] px-2.5 py-1.5 text-[11px] text-[var(--crm-warn-text)]">
                      To be confirmed: {aiMetaPreview.unconfirmedItems.join('; ')}
                    </div>
                  )}

                  {draftScaffolding.length > 0 && (
                    <p id="draft-scaffolding-note" role="status" className="rounded border border-[var(--crm-warn-border)] bg-[var(--crm-warn-bg)] px-2.5 py-1.5 text-[11px] text-[var(--crm-warn-text)]">
                      Not ready to send: this draft still contains {draftScaffolding.join(', ')}. These are notes for you, not for the supporter. Edit or remove {draftScaffolding.length === 1 ? 'it' : 'them'} to enable Send.
                    </p>
                  )}

                  {composerMode === 'reply' && detail.readOnlyMailbox && (
                    <p className="text-xs text-[var(--crm-text-muted)]">Zoho Mail is read-only. Save a draft here or reply in Zoho Mail.</p>
                  )}
                  {composerMode === 'reply' && detail.consentStatus === 'withdrawn' && (
                    <p className="flex items-center gap-1.5 text-xs text-[var(--crm-err-text)]">
                      <Lock size={13} aria-hidden="true" />
                      <span>Consent is withdrawn for this person/channel. Sending is blocked.</span>
                    </p>
                  )}

                  {composerMode === 'reply' && detail.conversation.humanAgentEligible && (
                    <p className="flex items-center gap-1.5 text-xs text-[var(--crm-primary)]">
                      <Clock size={13} aria-hidden="true" />
                      <span>24h window elapsed — human reply eligible within 7 days via Meta HUMAN_AGENT tag.</span>
                    </p>
                  )}

                  {composerMode === 'reply' && !detail.conversation.windowOpen && (
                    <div className="space-y-1.5">
                      <p className="flex items-center gap-1.5 text-xs text-[var(--crm-warn-text)]">
                        <Clock size={13} aria-hidden="true" />
                        <span>
                          {detail.conversation.requiresTemplate
                            ? '24h WhatsApp window is closed. Choose an approved template to send.'
                            : 'Messaging window is closed. Wait for new inbound or add an internal note.'}
                        </span>
                      </p>
                      {detail.conversation.requiresTemplate && (
                        <select
                          aria-label="Approved message template"
                          className="crm-select !min-h-10 !text-xs"
                          value={selectedTemplateId}
                          onChange={(e) => {
                            const id = e.target.value;
                            setSelectedTemplateId(id);
                            const found = (detail.approvedTemplates ?? []).find((t) => t.id === id);
                            if (found && !draftText.trim()) setDraftText(found.bodyText);
                          }}
                        >
                          <option value="">Select approved template…</option>
                          {(detail.approvedTemplates ?? []).map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name} ({t.language} · {t.category})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}

                  <textarea
                    rows={3}
                    aria-label={composerMode === 'note' ? 'Internal team note' : 'Reply message'}
                    placeholder={
                      composerMode === 'note'
                        ? 'Write an internal team note (never sent externally)…'
                        : 'Write a reply for human review before sending…'
                    }
                    className={`crm-input !py-2 text-sm ${
                      composerMode === 'note' ? 'border-[var(--crm-warn-border)] bg-[var(--crm-warn-bg)]' : ''
                    }`}
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={isOffline || busyAction || !draftText.trim() || composerMode === 'note'}
                      onClick={() => void handleSaveDraft()}
                      className="crm-btn-secondary !min-h-10 !text-xs"
                    >
                      Save draft
                    </button>
                    {composerMode === 'note' ? (
                      <button
                        type="submit"
                        disabled={isOffline || busyAction || !draftText.trim()}
                        className="crm-btn-secondary !min-h-10 !text-xs"
                      >
                        <StickyNote size={14} aria-hidden="true" />
                        <span>Add internal note</span>
                      </button>
                    ) : (
                      <button
                        type="submit"
                        disabled={
                          isOffline ||
                          busyAction ||
                          !draftText.trim() ||
                          !detail.canSend ||
                          draftScaffolding.length > 0 ||
                          detail.consentStatus === 'withdrawn' ||
                          (!detail.conversation.windowOpen && !selectedTemplateId)
                        }
                        aria-describedby={draftScaffolding.length > 0 ? 'draft-scaffolding-note' : undefined}
                        className="crm-btn-primary !min-h-10 !text-xs"
                      >
                        <Send size={14} aria-hidden="true" />
                        <span>
                          {selectedTemplateId
                            ? 'Send template'
                            : detail.conversation.humanAgentEligible
                              ? 'Send (Human Agent)'
                              : 'Send reply'}
                        </span>
                      </button>
                    )}
                  </div>
                </form>
              </div>

              {layout === 'expanded' && (
                <aside aria-label="Conversation context" className="w-[18rem] shrink-0 overflow-y-auto border-l border-[var(--crm-border)] bg-[var(--crm-sidebar)]">
                  {contextBody}
                </aside>
              )}
            </div>
          ) : null}
        </section>
      )}

      {contextOpen && detail && layout !== 'expanded' && (
        <Sheet onClose={() => setContextOpen(false)} label="Conversation context">
          <div data-app="crm" className="h-full overflow-y-auto bg-[var(--crm-surface)] text-[var(--crm-text)]">
            {contextBody}
          </div>
        </Sheet>
      )}

      {logOpen && (
        <AdaptiveDialog title="Log manual conversation" onClose={() => setLogOpen(false)}>
          <form onSubmit={(e) => void handleLogManual(e)} data-app="crm" className="space-y-3 text-xs text-[var(--crm-text)]">
            <div>
              <label htmlFor="log-conv-channel" className="mb-1 block font-medium text-[var(--crm-text-muted)]">Channel</label>
              <select id="log-conv-channel" className="crm-select" value={logChannel} onChange={(e) => setLogChannel(e.target.value as ConversationChannel)}>
                {CONVERSATION_CHANNELS.map((c) => (
                  <option key={c} value={c}>{c.replace('_', ' ')}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="log-conv-person" className="mb-1 block font-medium text-[var(--crm-text-muted)]">Person (optional)</label>
              <select id="log-conv-person" className="crm-select" value={logPersonId} onChange={(e) => setLogPersonId(e.target.value)}>
                <option value="">None / unmatched</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>{recordTitle(p)}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="log-conv-subject" className="mb-1 block font-medium text-[var(--crm-text-muted)]">Subject</label>
              <input id="log-conv-subject" type="text" className="crm-input" value={logSubject} onChange={(e) => setLogSubject(e.target.value)} required />
            </div>
            <div>
              <label htmlFor="log-conv-body" className="mb-1 block font-medium text-[var(--crm-text-muted)]">Summary / notes</label>
              <textarea id="log-conv-body" rows={3} className="crm-input !py-2" value={logBody} onChange={(e) => setLogBody(e.target.value)} required />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setLogOpen(false)} className="crm-btn-secondary">Cancel</button>
              <button type="submit" disabled={busyAction} className="crm-btn-primary">Log conversation</button>
            </div>
          </form>
        </AdaptiveDialog>
      )}

      {simOpen && (
        <AdaptiveDialog title="Simulate inbound message (local-test only)" onClose={() => setSimOpen(false)}>
          <form onSubmit={(e) => void handleSimulateInbound(e)} data-app="crm" className="space-y-3 text-xs text-[var(--crm-text)]">
            <p className="text-[var(--crm-text-muted)]">
              Matches active normalized endpoints against existing People records or places unmatched senders into Unmatched.
            </p>
            <div>
              <label htmlFor="sim-channel" className="mb-1 block font-medium text-[var(--crm-text-muted)]">Channel</label>
              <select id="sim-channel" className="crm-select" value={simChannel} onChange={(e) => setSimChannel(e.target.value as CrmChannel)}>
                {CRM_CHANNELS.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="sim-from" className="mb-1 block font-medium text-[var(--crm-text-muted)]">From (email, phone, or handle)</label>
              <input id="sim-from" type="text" className="crm-input" placeholder="+919847012345 or email" value={simFrom} onChange={(e) => setSimFrom(e.target.value)} required />
            </div>
            <div>
              <label htmlFor="sim-prog" className="mb-1 block font-medium text-[var(--crm-text-muted)]">Programme (optional)</label>
              <select id="sim-prog" className="crm-select" value={simProg} onChange={(e) => setSimProg(e.target.value)}>
                <option value="">Global / unspecified</option>
                {CRM_PROGRAMMES.map((p) => (
                  <option key={p.slug} value={p.slug}>{p.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="sim-body" className="mb-1 block font-medium text-[var(--crm-text-muted)]">Inbound message</label>
              <textarea id="sim-body" rows={3} className="crm-input !py-2" value={simBody} onChange={(e) => setSimBody(e.target.value)} required />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setSimOpen(false)} className="crm-btn-secondary">Cancel</button>
              <button type="submit" disabled={busyAction} className="crm-btn-primary">Simulate inbound</button>
            </div>
          </form>
        </AdaptiveDialog>
      )}
    </div>
  );
}

const FILTER_ORDER: ConversationFilter[] = ['all', 'needs_reply', 'mine', 'unassigned', 'unmatched', 'notifications', 'snoozed', 'closed'];
const FILTER_LABELS: Record<ConversationFilter, string> = {
  all: 'All',
  needs_reply: 'Needs reply',
  mine: 'Mine',
  unassigned: 'Unassigned',
  unmatched: 'Unmatched',
  notifications: 'Notifications',
  snoozed: 'Snoozed',
  closed: 'Closed',
};

function ChannelIcon({ channel }: { channel: string }) {
  const Icon = channel === 'email' ? Mail : channel === 'call' ? Phone : channel === 'in_person' ? Users : MessageSquare;
  return <Icon size={11} aria-hidden="true" />;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}

function shortTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const diffDays = (now.getTime() - ts) / 86_400_000;
  if (diffDays < 6) return d.toLocaleDateString(undefined, { weekday: 'short' });
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
