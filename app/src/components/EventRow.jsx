import { MapPin, Users, Building2 } from 'lucide-react';
import { dateRange, dayBadge, daysUntil, compact } from '../lib/format';
import { statusMeta, bestFootfall, EVENT_STATUSES, useExpos, sectorShort, TEAM, isProvenFit } from '../state/expos';
import { useExpoDrawers } from '../state/drawer';

export function FootfallPill({ e, long = false }) {
  const f = bestFootfall(e);
  if (f == null) return <span className="tag tag-muted">Footfall unknown</span>;
  const team = e.team_footfall != null;
  return (
    <span className={`tag ${f >= 10000 ? 'tag-green' : 'tag-amber'}`} title={team ? 'Counted by our team' : e.footfall_text || 'Organiser claim'}>
      <Users /> {compact(f)} visitors{long ? (team ? ' · our count' : ' · organiser claim') : ''}
    </span>
  );
}

export function StatusTag({ status }) {
  if (!status || status === 'new') return null;
  const m = statusMeta(status);
  return <span className={`tag ${m.tone}`}>{m.label}</span>;
}

/** Status dropdown usable right in the list — changes are saved for the whole team. */
export function StatusPicker({ e }) {
  const { setEventStatus } = useExpos();
  return (
    <select
      className={`status-pick s-${e.team_status || 'new'}`}
      value={e.team_status || 'new'}
      onClick={(x) => x.stopPropagation()}
      onKeyDown={(x) => x.stopPropagation()}
      onChange={(x) => setEventStatus(e, x.target.value)}
      title={statusMeta(e.team_status).hint}
      aria-label={`Status for ${e.name}`}
    >
      {EVENT_STATUSES.map((st) => (
        <option key={st.key} value={st.key}>{st.label}</option>
      ))}
    </select>
  );
}

/** Who in the team picked this event up for enquiry — saved for everyone. */
export function PickedByPicker({ e }) {
  const { updateEvent } = useExpos();
  const v = e.picked_by || '';
  return (
    <select
      className={`status-pick pick-by ${v ? `picked by-${v.toLowerCase()}` : ''}`}
      value={v}
      onClick={(x) => x.stopPropagation()}
      onKeyDown={(x) => x.stopPropagation()}
      onChange={(x) => updateEvent(e.id, { picked_by: x.target.value || null })}
      title="Who is enquiring about this event"
      aria-label={`Picked by, for ${e.name}`}
    >
      <option value="">Picked by…</option>
      {[...TEAM, ...(v && !TEAM.includes(v) ? [v] : [])].map((n) => <option key={n} value={n}>{n}</option>)}
    </select>
  );
}

export default function EventRow({ e }) {
  const { openEvent } = useExpoDrawers();
  const b = dayBadge(e.start_date);
  const d = daysUntil(e.start_date);
  const soon = e.end_date && d >= 0 && d <= 45;
  const tbc = !e.end_date; // only the month is known
  return (
    <div className="erow" role="button" tabIndex={0} onClick={() => openEvent(e.id)} onKeyDown={(k) => k.key === 'Enter' && openEvent(e.id)}>
      <div className={`datebox ${e.end_date && daysUntil(e.end_date) < 0 ? 'past' : ''}`}>
        <b>{tbc ? b.mon : b.day}</b>
        <span>{tbc ? 'TBC' : b.mon}</span>
      </div>
      <div style={{ minWidth: 0 }}>
        <div className="vname">
          <span>{e.name}</span>
          {e.country === 'UAE' && <span className="tag">UAE</span>}
        </div>
        <div className="vplace">
          <MapPin size={12} style={{ verticalAlign: -1, marginRight: 3 }} />
          {e.venue_name ? `${e.venue_name}, ` : ''}
          {e.city}
          <span className="soft"> · {dateRange(e.start_date, e.end_date)}</span>
        </div>
        <div className="tags" style={{ marginTop: 7 }}>
          {e.niches?.includes('We exhibited') && (
            <span className={`tag ${e.niches.includes('Paid back') ? 'tag-green' : 'tag-muted'}`} title="Share of our cost (excl. GST) this event brought back in revenue">
              We exhibited · {(e.niches.find((n) => n.startsWith('Result: ')) || '').replace('Result: ', '')}
            </span>
          )}
          {isProvenFit(e) && <span className="tag tag-amber" title="Looks like our winners: trader crowd, 3+ days, big business turnout or a traders’ body">Proven fit</span>}
          {e.niches?.includes('Partner acquisition') && <span className="tag tag-blue">Partner acquisition</span>}
          {(e.sectors || []).slice(0, 3).map((n) => (
            <span key={n} className="tag" title={n}>{sectorShort(n)}</span>
          ))}
          {e.sectors?.length > 3 && <span className="tag" title={e.sectors.slice(3).join('\n')}>+{e.sectors.length - 3}</span>}
        </div>
      </div>
      <div className="erow-side">
        <div className="pick-row">
          {/* shown once the picked_by column exists (supabase/expos-picked-by.sql) */}
          {'picked_by' in e && <PickedByPicker e={e} />}
          <StatusPicker e={e} />
        </div>
        <FootfallPill e={e} />
        {e.audience && <span className="hint">{e.audience}</span>}
        {e.exhibitors ? (
          <span className="hint">
            <Building2 size={12} style={{ verticalAlign: -1 }} /> {compact(e.exhibitors)} exhibitors
          </span>
        ) : null}
        {soon && <span className="hint" style={{ color: 'var(--red)', fontWeight: 600 }}>{d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : `in ${d} days`}</span>}
      </div>
    </div>
  );
}
