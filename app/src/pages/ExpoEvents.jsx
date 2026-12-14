import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search, CalendarX2, Download, SlidersHorizontal, X } from 'lucide-react';
import { useExpos, EXPO_SECTORS, EVENT_STATUSES, bestFootfall, sectorScore, sectorShort, TEAM, isProvenFit } from '../state/expos';
import { useStore } from '../state/store';
import { monthLabel, compact } from '../lib/format';
import EventRow from '../components/EventRow';
import ExposGate from '../components/ExposGate';

const FOOTFALL_STEPS = [0, 5000, 7000, 10000, 25000, 50000, 100000];
const WHEN = {
  upcoming: 'All upcoming',
  range: 'Custom dates…',
  past: 'Past 12 months',
  all: 'All dates',
};
// One-click windows starting today (they fill the custom From / To dates).
const QUICK = [
  ['10 days', 10], ['1 month', 30], ['3 months', 91], ['4 months', 122], ['6 months', 183],
];
const UAE_DEFAULT_CITY = 'Dubai';
const PARTNER = 'Partner acquisition';
const today = () => new Date().toISOString().slice(0, 10);
const plusDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const uniq = (a) => [...new Set(a.filter(Boolean))].sort((x, y) => x.localeCompare(y));

function toCsv(rows) {
  const cols = ['name', 'start', 'end', 'city', 'country', 'venue', 'footfall', 'footfall_source', 'exhibitors', 'audience', 'sectors', 'organiser', 'organiser_phone', 'website', 'team_status'];
  const esc = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  return [cols.join(','), ...rows.map((e) =>
    [e.name, e.start_date, e.end_date, e.city, e.country, e.venue_name, bestFootfall(e), e.team_footfall != null ? 'Our team' : e.footfall_source,
      e.exhibitors, e.audience, (e.sectors || []).join(' / '), e.organiser, e.organiser_phone, e.website, e.team_status].map(esc).join(','))].join('\n');
}

export default function ExpoEvents() {
  const { events, status } = useExpos();
  const { notify } = useStore();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') || '');
  const [limit, setLimit] = useState(80);
  const [sheet, setSheet] = useState(false); // phone: filters open as a bottom sheet

  const f = {
    country: params.get('country') || 'all',
    when: params.get('when') || 'upcoming',
    from: params.get('from') || '',
    to: params.get('to') || '',
    city: params.get('city') || '',
    venue: params.get('venue') || '',
    month: params.get('month') || '',
    sectors: params.getAll('sector'),
    // only "Partner acquisition" is offered now; older niche links still filter
    niches: params.getAll('niche'),
    minFoot: params.has('ff') ? Number(params.get('ff')) : 10000,
    unknown: params.get('unk') !== '0',
    audience: params.get('aud') || '',
    status: params.get('status') || '',
    picker: params.get('by') || '',
    fit: params.get('fit') === '1',
    sort: params.get('sort') || 'date',
  };
  const update = (changes) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      next.delete(key);
      if (Array.isArray(value)) value.forEach((x) => next.append(key, x));
      else if (value !== '' && value != null) next.set(key, value);
    }
    setParams(next, { replace: true });
  };
  const set = (key, value) => {
    if (key === 'country') return update({ country: value === 'all' ? '' : value, city: value === 'UAE' ? UAE_DEFAULT_CITY : '', venue: '' });
    if (key === 'city') return update({ city: value, venue: '' });
    if (key === 'when') return update({ when: value, ...(value === 'range' ? { from: params.get('from') || today(), to: params.get('to') || plusDays(60) } : { from: '', to: '' }) });
    return update({ [key]: value });
  };
  useEffect(() => setLimit(80), [params, q]);
  // Phone filter sheet: keep the list behind it still while it's open.
  useEffect(() => {
    if (!sheet) return undefined;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = ''; };
  }, [sheet]);

  const inCountry = useMemo(() => events.filter((e) => f.country === 'all' || e.country === f.country), [events, f.country]);
  const cities = useMemo(() => uniq(inCountry.map((e) => e.city)), [inCountry]);
  const venueNames = useMemo(() => uniq(inCountry.filter((e) => !f.city || e.city === f.city).map((e) => e.venue_name)), [inCountry, f.city]);

  const inWindow = useMemo(() => {
    const t = today();
    return inCountry.filter((e) => {
      const end = e.end_date || e.start_date;
      if (!e.start_date) return f.when === 'all';
      switch (f.when) {
        case 'upcoming': return end >= t || (!e.end_date && e.start_date.slice(0, 7) >= t.slice(0, 7));
        case 'range': {
          // overlaps the chosen period (month-only events count if their month overlaps)
          const s0 = e.start_date;
          const e0 = e.end_date || `${e.start_date.slice(0, 7)}-28`;
          return (!f.from || e0 >= f.from) && (!f.to || s0 <= f.to);
        }
        case 'past': return end < t && e.start_date >= plusDays(-365);
        default: return true;
      }
    });
  }, [inCountry, f.when, f.from, f.to]);

  // Months that have events in the chosen period, for the Month dropdown.
  const months = useMemo(() => {
    const c = new Map();
    for (const e of inWindow) if (e.start_date) c.set(e.start_date.slice(0, 7), (c.get(e.start_date.slice(0, 7)) || 0) + 1);
    return [...c.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [inWindow]);

  // Everything except the partner and sector choices.
  const base = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return inWindow.filter((e) => {
      if (f.month) {
        // events spanning two months count in both
        const s0 = e.start_date?.slice(0, 7);
        const e0 = (e.end_date || e.start_date)?.slice(0, 7);
        if (!s0 || s0 > f.month || e0 < f.month) return false;
      }
      if (f.city && e.city !== f.city) return false;
      if (f.venue && e.venue_name !== f.venue) return false;
      if (f.audience && !(e.audience || '').includes(f.audience)) return false;
      if (f.status ? e.team_status !== f.status : e.team_status === 'not_for_us') return false;
      if (f.picker && (f.picker === 'none' ? e.picked_by : e.picked_by !== f.picker)) return false;
      if (f.fit && !isProvenFit(e)) return false;
      const ff = bestFootfall(e);
      if (ff == null ? !f.unknown : ff < f.minFoot) return false;
      if (needle) {
        const hay = `${e.name} ${e.description || ''} ${e.venue_name || ''} ${e.city} ${e.organiser || ''} ${(e.industries || []).join(' ')} ${(e.sectors || []).join(' ')}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [inWindow, q, f.month, f.city, f.venue, f.audience, f.status, f.picker, f.fit, f.minFoot, f.unknown]);

  const inNiche = (e) => !f.niches.length || f.niches.some((n) => e.niches?.includes(n));
  const inSector = (e) => !f.sectors.length || f.sectors.some((x) => e.sectors?.includes(x));
  // Everything except the sector choice, so the sector list can show live counts.
  const beforeSector = useMemo(() => base.filter(inNiche), [base, f.niches.join('|')]); // eslint-disable-line
  const sectorCount = useMemo(() => {
    const c = {};
    for (const e of beforeSector) for (const x of e.sectors || []) c[x] = (c[x] || 0) + 1;
    return c;
  }, [beforeSector]);

  const filtered = useMemo(() => {
    let out = f.sectors.length ? beforeSector.filter(inSector) : beforeSector;
    if (f.sort === 'footfall') out = [...out].sort((a, b) => (bestFootfall(b) ?? -1) - (bestFootfall(a) ?? -1));
    // our biggest customer segments first, then the bigger crowd, then the sooner date
    else if (f.sort === 'fit') out = [...out].sort((a, b) => sectorScore(b, f.sectors) - sectorScore(a, f.sectors) || (bestFootfall(b) ?? -1) - (bestFootfall(a) ?? -1) || (a.start_date || '').localeCompare(b.start_date || ''));
    else if (f.when === 'past') out = [...out].sort((a, b) => (b.start_date || '').localeCompare(a.start_date || ''));
    return out;
  }, [beforeSector, f.sectors.join('|'), f.sort, f.when]); // eslint-disable-line


  const stats = useMemo(() => ({
    total: inWindow.length,
    big: inWindow.filter((e) => (bestFootfall(e) ?? 0) >= 10000).length,
    considering: inWindow.filter((e) => e.team_status === 'considering').length,
    selected: inWindow.filter((e) => e.team_status === 'selected').length,
    hidden: inWindow.filter((e) => e.team_status === 'not_for_us').length,
    going: inWindow.filter((e) => e.team_status === 'going').length,
  }), [inWindow]);

  const shown = filtered.slice(0, limit);
  const groups = useMemo(() => {
    if (f.sort !== 'date') return [{ key: 'all', label: null, rows: shown }];
    const g = [];
    for (const e of shown) {
      const key = (e.start_date || '').slice(0, 7) || 'tba';
      if (!g.length || g[g.length - 1].key !== key) g.push({ key, label: key === 'tba' ? 'Dates TBA' : monthLabel(e.start_date), rows: [] });
      g[g.length - 1].rows.push(e);
    }
    return g;
  }, [shown, f.sort]);

  const activeCount = [f.month, f.city, f.venue, f.audience, f.status, f.picker, f.fit, params.has('ff'), params.has('unk'), params.has('when')].filter(Boolean).length + f.niches.length + f.sectors.length;
  const filtersOn = activeCount > 0;
  const clearFilters = () => {
    setQ('');
    setParams(new URLSearchParams(f.country !== 'all' ? { country: f.country } : {}), { replace: true });
  };

  const exportCsv = () => {
    const blob = new Blob(['﻿' + toCsv(filtered)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'vyapar-expos.csv';
    a.click();
    URL.revokeObjectURL(a.href);
    notify(`Exported ${filtered.length} events`);
  };

  // Cities in the chosen country and period, busiest first, for the City list.
  const cityCounts = useMemo(() => {
    const c = new Map();
    for (const e of inWindow) if (e.city) c.set(e.city, (c.get(e.city) || 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [inWindow]);
  const partnerCount = useMemo(() => base.filter((e) => e.niches?.includes(PARTNER)).length, [base]);
  const fitCount = useMemo(() => inWindow.filter(isProvenFit).length, [inWindow]);
  // Niche tick-boxes combine (any of them). "We exhibited" events are in the past, so show all dates.
  const toggleNiche = (n, on) => {
    const next = on ? [...new Set([...f.niches, n])] : f.niches.filter((x) => x !== n);
    update({ niche: next, ...(on && (n === 'We exhibited' || n === 'Paid back') && f.when === 'upcoming' ? { when: 'all' } : {}) });
  };
  const quickOn = QUICK.find(([, days]) => f.when === 'range' && f.from === today() && f.to === plusDays(days));
  const whenValue = quickOn ? `q${quickOn[1]}` : f.when;
  const pickWhen = (v) => {
    if (v.startsWith('q')) return update({ when: 'range', from: today(), to: plusDays(Number(v.slice(1))) });
    return set('when', v === 'upcoming' ? '' : v);
  };

  // Applied filters, shown as removable chips above the results.
  const applied = [
    q.trim() && { key: 'q', label: `“${q.trim()}”`, clear: () => setQ('') },
    f.fit && { key: 'fit', label: 'Proven fit', clear: () => set('fit', '') },
    ...f.niches.map((n) => ({ key: `n:${n}`, label: n, clear: () => toggleNiche(n, false) })),
    f.when !== 'upcoming' && { key: 'when', label: quickOn ? `Next ${quickOn[0]}` : f.when === 'range' ? `${f.from || '…'} → ${f.to || '…'}` : WHEN[f.when], clear: () => update({ when: '', from: '', to: '' }) },
    f.month && { key: 'month', label: monthLabel(`${f.month}-01`), clear: () => set('month', '') },
    f.city && { key: 'city', label: f.city, clear: () => update({ city: '', venue: '' }) },
    f.venue && { key: 'venue', label: f.venue, clear: () => set('venue', '') },
    f.minFoot !== 10000 && { key: 'ff', label: f.minFoot ? `${compact(f.minFoot)}+ visitors` : 'Any footfall', clear: () => set('ff', '') },
    !f.unknown && { key: 'unk', label: 'Known footfall only', clear: () => set('unk', '') },
    f.audience && { key: 'aud', label: f.audience === 'B2B' ? 'B2B (trade)' : 'Consumer', clear: () => set('aud', '') },
    f.status && { key: 'status', label: EVENT_STATUSES.find((x) => x.key === f.status)?.label, clear: () => set('status', '') },
    f.picker && { key: 'by', label: f.picker === 'none' ? 'Not picked yet' : `Picked by ${f.picker}`, clear: () => set('by', '') },
    ...f.sectors.map((x) => ({ key: `s:${x}`, label: sectorShort(x), clear: () => set('sector', f.sectors.filter((y) => y !== x)) })),
  ].filter(Boolean);

  if (status !== 'ready') return <ExposGate />;

  return (
    <div className="page" style={{ paddingTop: 16 }}>
      {/* Top bar: country, search */}
      <div className="ev-top">
        <div className="title">
          <h1>Events</h1>
          <p>Expos and trade shows in India and the UAE</p>
        </div>
        <div className="seg" role="tablist" aria-label="Country">
          {[['all', 'All'], ['India', 'India'], ['UAE', 'UAE']].map(([k, l]) => (
            <button key={k} className={f.country === k ? 'on' : ''} onClick={() => set('country', k)}>{l}</button>
          ))}
        </div>
        <div className="input-icon grow">
          <Search />
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search events, organisers, cities" />
        </div>
        <button className="btn btn-sm only-phone" onClick={() => setSheet(true)}>
          <SlidersHorizontal /> Filters{activeCount ? ` · ${activeCount}` : ''}
        </button>
        <button className="btn btn-sm hide-phone" onClick={exportCsv} disabled={!filtered.length}><Download /> CSV</button>
      </div>

      <div className="ev-layout no-map">
        {/* Left: filter panel */}
        {sheet && <div className="sheet-scrim only-phone" onClick={() => setSheet(false)} />}
        <aside className={`ev-side fpanel ${sheet ? 'open' : ''}`} aria-label="Filters">
          <div className="fpanel-head">
            <b>Select filters</b>
            {filtersOn && <button className="link" onClick={clearFilters}>Clear all</button>}
            <button className="icon-btn only-phone" onClick={() => setSheet(false)} aria-label="Close filters"><X /></button>
          </div>

          <FSection title="Suggested for you">
            <Opt type="checkbox" on={f.fit} onChange={(on) => set('fit', on ? '1' : '')} label="Proven fit (like our winners)" count={fitCount} hint="Upcoming India events like BVM, Global Maratha and AutoTechnicia: trader and shop-owner crowds, 3+ days, big business turnout or a traders’ body behind it" />
            <Opt type="checkbox" on={f.niches.includes('We exhibited')} onChange={(on) => toggleNiche('We exhibited', on)} label="We exhibited" hint="Events Vyapar exhibited at, with the share of cost recovered" />
            <Opt type="checkbox" on={f.niches.includes('Paid back')} onChange={(on) => toggleNiche('Paid back', on)} label="Paid back (100%+ recovered)" />
            <Opt type="checkbox" on={f.niches.includes(PARTNER)} onChange={(on) => toggleNiche(PARTNER, on)} label="Partner acquisition events" count={partnerCount} />
            <Opt type="checkbox" on={f.status === 'considering'} onChange={(on) => set('status', on ? 'considering' : '')} label="Marked Considering" count={stats.considering} />
            <Opt type="checkbox" on={f.minFoot >= 25000 && !f.unknown} onChange={(on) => update(on ? { ff: '25000', unk: '0' } : { ff: '', unk: '' })} label="Big crowds (25k+ visitors)" />
          </FSection>

          <FSection title="When">
            {[['upcoming', 'All upcoming'], ...QUICK.map(([label, days]) => [`q${days}`, `Next ${label}`]), ['range', 'Custom dates'], ['past', 'Past 12 months'], ['all', 'All dates']].map(([k, l]) => (
              <Opt key={k} type="radio" name="when" on={whenValue === k} onChange={() => pickWhen(k)} label={l} />
            ))}
            {f.when === 'range' && !quickOn && (
              <div className="date-range">
                <label className="field"><span className="label">From</span><input className="input" type="date" value={f.from} onChange={(e) => update({ from: e.target.value })} /></label>
                <label className="field"><span className="label">To</span><input className="input" type="date" value={f.to} min={f.from || undefined} onChange={(e) => update({ to: e.target.value })} /></label>
              </div>
            )}
            <select className="select fpanel-select" value={f.month} onChange={(e) => set('month', e.target.value)} aria-label="Month">
              <option value="">Any month</option>
              {f.month && !months.some(([m]) => m === f.month) && <option value={f.month}>{monthLabel(`${f.month}-01`)}</option>}
              {months.map(([m, n]) => <option key={m} value={m}>{monthLabel(`${m}-01`)} ({n})</option>)}
            </select>
          </FSection>

          <FSection title="City" more={cityCounts.length > 6 ? cityCounts.length - 6 : 0}>
            {(showAll) => (
              <>
                <Opt type="radio" name="city" on={!f.city} onChange={() => set('city', '')} label={f.country === 'UAE' ? 'All UAE cities' : 'All cities'} />
                {(showAll ? cityCounts : cityCounts.slice(0, 6).concat(f.city && !cityCounts.slice(0, 6).some(([c]) => c === f.city) ? cityCounts.filter(([c]) => c === f.city) : [])).map(([c, n]) => (
                  <Opt key={c} type="radio" name="city" on={f.city === c} onChange={() => set('city', c)} label={c} count={n} />
                ))}
                {f.city && venueNames.length > 1 && (
                  <select className="select fpanel-select" value={f.venue} onChange={(e) => set('venue', e.target.value)} aria-label="Venue">
                    <option value="">All venues in {f.city}</option>
                    {venueNames.map((v) => <option key={v}>{v}</option>)}
                  </select>
                )}
              </>
            )}
          </FSection>

          <FSection title="Footfall (visitors)">
            {FOOTFALL_STEPS.map((n) => (
              <Opt key={n} type="radio" name="ff" on={f.minFoot === n} onChange={() => set('ff', n === 10000 ? '' : String(n))} label={n === 0 ? 'Any' : `${compact(n)}+ visitors`} />
            ))}
            <Opt type="checkbox" on={f.unknown} onChange={(on) => set('unk', on ? '' : '0')} label="Include unknown footfall" hint="Many organisers don’t publish visitor numbers" />
          </FSection>

          <FSection title="Sector" more={EXPO_SECTORS.length - 6} clear={f.sectors.length ? () => set('sector', []) : null}>
            {(showAll) => (showAll ? EXPO_SECTORS : EXPO_SECTORS.filter((x, i) => i < 6 || f.sectors.includes(x.name))).map(({ name }) => {
              const on = f.sectors.includes(name);
              return <Opt key={name} type="checkbox" on={on} onChange={() => set('sector', on ? f.sectors.filter((x) => x !== name) : [...f.sectors, name])} label={name} count={sectorCount[name] || 0} />;
            })}
          </FSection>

          <FSection title="Audience">
            {[['', 'B2B and consumer'], ['B2B', 'B2B (trade)'], ['B2C', 'Consumer']].map(([k, l]) => (
              <Opt key={k || 'all'} type="radio" name="aud" on={f.audience === k} onChange={() => set('aud', k)} label={l} />
            ))}
          </FSection>

          <FSection title="Our status">
            <Opt type="radio" name="status" on={!f.status} onChange={() => set('status', '')} label="Any status" />
            {EVENT_STATUSES.map((x) => (
              <Opt key={x.key} type="radio" name="status" on={f.status === x.key} onChange={() => set('status', x.key)} label={x.label} />
            ))}
          </FSection>

          {events.length > 0 && 'picked_by' in events[0] && <FSection title="Picked by">
            <Opt type="radio" name="by" on={!f.picker} onChange={() => set('by', '')} label="Anyone" />
            {TEAM.map((n) => (
              <Opt key={n} type="radio" name="by" on={f.picker === n} onChange={() => set('by', n)} label={<><span className={`who-dot by-${n.toLowerCase()}`} />{n}</>} count={inWindow.filter((e) => e.picked_by === n).length} />
            ))}
            <Opt type="radio" name="by" on={f.picker === 'none'} onChange={() => set('by', 'none')} label="Not picked yet" />
          </FSection>}

          <div className="sheet-foot only-phone">
            <button className="btn btn-primary" style={{ width: '100%' }} onClick={() => setSheet(false)}>
              Show {filtered.length.toLocaleString('en-IN')} events
            </button>
          </div>
        </aside>

        {/* Results */}
        <main className="ev-main">
          <div className="results-bar">
            <div className="results-count">
              <b>{filtered.length.toLocaleString('en-IN')}</b> events
              <span className="soft"> · {stats.considering} considering · {stats.selected} selected · {stats.going} going</span>
            </div>
            <div className="sort-tabs" role="tablist" aria-label="Sort">
              <span className="soft">Sort by</span>
              {[['date', 'Date'], ['footfall', 'Biggest footfall'], ['fit', 'Top sectors first']].map(([k, l]) => (
                <button key={k} role="tab" aria-selected={f.sort === k} className={f.sort === k ? 'on' : ''} onClick={() => set('sort', k === 'date' ? '' : k)}>{l}</button>
              ))}
            </div>
          </div>

          {applied.length > 0 && (
            <div className="applied">
              <span className="soft">Applied filters</span>
              {applied.map((a) => (
                <button key={a.key} className="applied-chip" onClick={a.clear} title="Remove this filter">
                  {a.label} <X size={12} />
                </button>
              ))}
              <button className="link" onClick={clearFilters}>Clear all</button>
            </div>
          )}

          {stats.hidden > 0 && !f.status && (
            <p className="hint" style={{ margin: '6px 2px 0' }}>
              {stats.hidden} event{stats.hidden === 1 ? '' : 's'} marked Not for us {stats.hidden === 1 ? 'is' : 'are'} hidden. <button className="link" onClick={() => set('status', 'not_for_us')}>Show</button>
            </p>
          )}

          {filtered.length === 0 ? (
            <div className="card empty" style={{ marginTop: 12 }}>
              <div className="empty-icon"><CalendarX2 /></div>
              <h3>No events match</h3>
              <p>Remove a filter above, lower the footfall bar, or widen the dates.</p>
            </div>
          ) : (
            <>
              {groups.map((g) => (
                <section key={g.key}>
                  {g.label && (
                    <div className="month-head">
                      <h3>{g.label}</h3>
                      <span>{g.rows.length} event{g.rows.length === 1 ? '' : 's'}</span>
                    </div>
                  )}
                  <div className="vlist" style={g.label ? undefined : { marginTop: 10 }}>
                    {g.rows.map((e) => <EventRow key={e.id} e={e} />)}
                  </div>
                </section>
              ))}
              {filtered.length > limit && (
                <div style={{ textAlign: 'center', marginTop: 16 }}>
                  <button className="btn btn-sm" onClick={() => setLimit((l) => l + 120)}>Show more ({filtered.length - limit} left)</button>
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

/** One filter section: title, options, and an optional "Show N more" for long lists. */
function FSection({ title, children, more = 0, clear = null }) {
  const [showAll, setShowAll] = useState(false);
  return (
    <section className="fsec">
      <div className="fsec-title">
        <h4>{title}</h4>
        {clear && <button className="link" onClick={clear}>Clear</button>}
      </div>
      <div className="fsec-body">{typeof children === 'function' ? children(showAll) : children}</div>
      {more > 0 && (
        <button className="link fsec-more" onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'Show less' : `Show ${more} more`}
        </button>
      )}
    </section>
  );
}

/** A checkbox or radio row with an optional count on the right. */
function Opt({ type, name, on, onChange, label, count, hint }) {
  return (
    <label className={`fopt ${on ? 'on' : ''}`} title={hint || undefined}>
      <input type={type} name={name} checked={on} onChange={(e) => onChange(e.target.checked)} />
      <span className="fopt-label">{label}</span>
      {count != null && <span className="fopt-count">{count.toLocaleString('en-IN')}</span>}
    </label>
  );
}
