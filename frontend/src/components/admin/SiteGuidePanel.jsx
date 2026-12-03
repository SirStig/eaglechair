import { useEffect, useState } from 'react';
import { MessageSquare } from 'lucide-react';
import apiClient from '../../config/apiClient';
import { EmptyRow, Panel, RankedList, Segmented } from './analyticsUi';

/**
 * Eagle Bot activity (read-only): self-serve vs handoff sessions, quotes
 * submitted in the guide, model use, and the turns it rejected. Messages are
 * redacted server-side before they are stored; events are kept 30 days.
 */

const nf = new Intl.NumberFormat('en-US');

const Stat = ({ label, value, hint }) => (
  <div className="min-w-0">
    <p className="text-xs text-dark-200">{label}</p>
    <p className="text-lg font-semibold tabular-nums text-dark-50">{value}</p>
    {hint && <p className="text-[11px] text-dark-300">{hint}</p>}
  </div>
);

const SiteGuidePanel = ({ days }) => {
  const range = Math.min(Number(days) || 30, 90);
  const [summary, setSummary] = useState(null);
  const [events, setEvents] = useState([]);
  const [view, setView] = useState('rejects');
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      apiClient.get(`/api/v1/admin/support-chat/summary?days=${range}`),
      apiClient.get(`/api/v1/admin/support-chat/events?kind=${view}&page_size=25`),
    ])
      .then(([s, e]) => {
        if (cancelled) return;
        setSummary(s);
        setEvents(e?.items || []);
      })
      .catch((err) => {
        // Admins without sales access can't read guide activity
        if (!cancelled && (err?.status === 403 || err?.status === 404)) setHidden(true);
      });
    return () => { cancelled = true; };
  }, [range, view]);

  if (hidden || !summary) return null;

  const sessions = summary.self_serve_sessions + summary.handoff_sessions;
  const selfServeShare = sessions ? Math.round((summary.self_serve_sessions / sessions) * 100) : null;

  return (
    <Panel
      title="Eagle Bot"
      subtitle={`Website chat · last ${summary.days} days · ${nf.format(summary.sessions)} conversations · kept 30 days`}
      icon={MessageSquare}
      action={
        <Segmented
          label="Eagle Bot view"
          value={view}
          onChange={setView}
          options={[
            { value: 'rejects', label: 'Rejects' },
            { value: 'quotes', label: 'Quotes' },
            { value: 'handoffs', label: 'Handoffs' },
          ]}
        />
      }
    >
      <div className="grid grid-cols-2 gap-4 border-b border-white/[0.06] px-5 py-4 sm:grid-cols-3 lg:grid-cols-6">
        <Stat
          label="Answered by Eagle Bot"
          value={nf.format(summary.self_serve_sessions)}
          hint={selfServeShare != null ? `${selfServeShare}% of finished conversations` : null}
        />
        <Stat label="Sent to sales" value={nf.format(summary.handoff_sessions)} />
        <Stat label="Quote requests sent" value={nf.format(summary.quotes_submitted)} />
        <Stat label="Turns" value={nf.format(summary.turns)} />
        <Stat
          label="Model calls"
          value={nf.format(summary.model_calls)}
          hint={summary.avg_model_latency_ms ? `avg ${nf.format(summary.avg_model_latency_ms)} ms` : null}
        />
        <Stat label="Not understood" value={nf.format(summary.rejects + summary.fallbacks)} />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2">
        <div className="border-b border-white/[0.06] lg:border-b-0 lg:border-r">
          <p className="px-5 pt-3 text-xs font-semibold uppercase tracking-wide text-dark-200">Reasons</p>
          <RankedList
            valueLabel="turns"
            empty="Nothing rejected."
            rows={summary.reasons.map((r) => ({ key: r.result, label: r.result, value: r.count }))}
          />
        </div>
        <div>
          <p className="px-5 pt-3 text-xs font-semibold uppercase tracking-wide text-dark-200">Recent</p>
          {events.length === 0 ? (
            <EmptyRow>No Eagle Bot activity here yet.</EmptyRow>
          ) : (
            <ul className="max-h-72 divide-y divide-white/[0.06] overflow-y-auto">
              {events.map((e) => (
                <li key={e.id} className="px-5 py-2 text-xs">
                  <div className="flex justify-between gap-3 text-dark-200">
                    <span className="truncate">{e.result}{e.quote_number ? ` · ${e.quote_number}` : ''}</span>
                    <time dateTime={e.created_at} className="flex-shrink-0">
                      {e.created_at ? new Date(`${e.created_at}Z`).toLocaleString() : ''}
                    </time>
                  </div>
                  {e.message && <p className="mt-0.5 break-words text-dark-50">{e.message}</p>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Panel>
  );
};

export default SiteGuidePanel;
