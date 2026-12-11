import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight } from 'lucide-react';
import { rebirthBookingPath, type RebirthFollowUpsResponse } from '../../../../shared/crm/externalBookings';
import { useCrmStatus } from '../../../core/crmStatus';
import { useStore } from '../../../core/store';
import { onlineStore } from '../../../core/sync/engine';
import { fetchRebirthFollowUps } from '../api';

function FollowUpsCard() {
  const online = useStore(onlineStore);
  const [data, setData] = useState<RebirthFollowUpsResponse | null>(null);
  const [failure, setFailure] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!online) return;
    let active = true;
    setData(null);
    setFailure(false);
    void fetchRebirthFollowUps().then((response) => {
      if (active) setData(response);
    }).catch(() => {
      if (active) setFailure(true);
    });
    return () => { active = false; };
  }, [online, reload]);

  return (
    <section aria-labelledby="crm-rebirth-follow-ups" className="min-w-0 space-y-2 px-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="crm-rebirth-follow-ups" className="crm-label">Rebirth follow-ups</h2>
        <Link to="/crm/bookings/external" className="crm-link inline-flex items-center gap-1 text-xs">Open Rebirth bookings <ArrowRight size={12} aria-hidden="true" /></Link>
      </div>
      {!online ? <p className="text-sm text-[var(--crm-text-muted)]">Reconnect to load follow-ups.</p> : failure ? (
        <div className="flex flex-wrap items-center gap-3"><p role="status" className="text-sm text-[var(--crm-err-text)]">Could not load Rebirth follow-ups.</p><button type="button" className="crm-btn-secondary" onClick={() => setReload((value) => value + 1)}>Retry</button></div>
      ) : data ? (
        <>
          <ul className="space-y-0.5 text-xs text-[var(--crm-text-muted)]">
            {data.sources.map((source) => (
              <li key={source.environment}>
                <span className="font-medium text-[var(--crm-text)]">{source.environment === 'test' ? 'Test' : 'Live'}</span>
                {' · '}{source.paused ? 'Sync paused' : source.lastAppliedAt ? `Last import ${new Date(source.lastAppliedAt).toLocaleString()}` : 'Waiting for the first import'}
                {source.collectionPaused !== null && source.lastAppliedAt !== null && <span> · {source.collectionPaused} with collection paused</span>}
                {!!source.confirmedWithoutPerson && (
                  <Link to={`/crm/bookings/external?environment=${source.environment}&filter=unlinked`} className="crm-link flex min-h-11 items-center">
                    Review {source.confirmedWithoutPerson} confirmed {source.confirmedWithoutPerson === 1 ? 'booking' : 'bookings'} without a linked person
                  </Link>
                )}
              </li>
            ))}
          </ul>
          {data.partial && <p className="text-sm text-[var(--crm-warn-text)]">Partial results. The scan reached its limit.</p>}
          {data.limited && <p className="text-sm text-[var(--crm-text-muted)]">Some records are not visible to you.</p>}
          {data.items.length ? (
            <details open>
              <summary className="cursor-pointer py-1 text-[13px] font-medium">{data.items.length} visible due follow-ups</summary>
              <ul className="divide-y divide-[var(--crm-border)]">
                {data.items.map((item) => (
                  <li key={`${item.environment}:${item.externalId}`}>
                    <Link to={rebirthBookingPath(item.environment, item.externalId)} className="flex min-h-9 flex-col justify-center py-1.5 text-[13px] hover:underline">
                      <span className="min-w-0 break-words font-medium">{item.label}</span>
                      <span className="text-xs text-[var(--crm-text-muted)]">{item.followUpOn} · {item.assignedToMe ? 'Assigned to you' : 'Unassigned'}{item.environment === 'test' ? ' · Test' : ''}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          ) : <p className="text-[13px] text-[var(--crm-text-muted)]">{data.sources.length ? 'No visible follow-ups due.' : 'Waiting for a Rebirth import source.'}</p>}
        </>
      ) : <p role="status" className="text-sm text-[var(--crm-text-muted)]">Loading follow-ups…</p>}
    </section>
  );
}

export function RebirthFollowUps() {
  const { revision } = useCrmStatus();
  return <FollowUpsCard key={revision} />;
}
