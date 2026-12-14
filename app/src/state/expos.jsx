import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useStore } from './store';

const EVENTS = 'hub_events';
const VENUES = 'hub_venues';
const NOTES = 'hub_event_notes';
const PAGE = 1000;
const Ctx = createContext(null);

const isMissingTable = (err) =>
  err && (err.code === '42P01' || err.code === 'PGRST205' || /could not find the table|does not exist/i.test(err.message || ''));

async function fetchAll(table, build) {
  const { count, error } = await build(supabase.from(table).select('id', { count: 'exact', head: true }));
  if (error) throw error;
  const pages = await Promise.all(
    Array.from({ length: Math.max(1, Math.ceil((count || 0) / PAGE)) }, (_, i) =>
      build(supabase.from(table).select('*')).order('id').range(i * PAGE, i * PAGE + PAGE - 1)
    )
  );
  const bad = pages.find((p) => p.error);
  if (bad) throw bad.error;
  return pages.flatMap((p) => p.data);
}

export function ExposProvider({ children }) {
  const { notify, me } = useStore();
  const [events, setEvents] = useState([]);
  const [venues, setVenues] = useState([]);
  const [status, setStatus] = useState('idle'); // idle | loading | ready | setup | error
  const [error, setError] = useState(null);
  const started = useRef(false);

  const load = useCallback(async () => {
    started.current = true;
    setStatus((s) => (s === 'ready' ? s : 'loading'));
    try {
      const [ev, vn] = await Promise.all([
        fetchAll(EVENTS, (q) => q.eq('is_archived', false)),
        fetchAll(VENUES, (q) => q),
      ]);
      setEvents(ev.map(withSectors).sort((a, b) => (a.start_date || '').localeCompare(b.start_date || '')));
      setVenues(vn.sort((a, b) => a.name.localeCompare(b.name)));
      setStatus('ready');
    } catch (err) {
      setError(err);
      setStatus(isMissingTable(err) ? 'setup' : 'error');
    }
  }, []);

  const ensure = useCallback(() => {
    if (!started.current) load();
  }, [load]);

  // Pick up teammates' changes when someone comes back to the tab.
  useEffect(() => {
    let last = Date.now();
    const onVisible = () => {
      if (started.current && document.visibilityState === 'visible' && Date.now() - last > 60_000) {
        last = Date.now();
        load();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  const updateEvent = useCallback(
    async (id, patch) => {
      const prev = events.find((e) => e.id === id);
      setEvents((es) => es.map((e) => (e.id === id ? { ...e, ...patch } : e)));
      const { error: err } = await supabase.from(EVENTS).update(patch).eq('id', id);
      if (err) {
        setEvents((es) => es.map((e) => (e.id === id ? prev : e)));
        notify(`Couldn’t save: ${err.message}`, 'error');
        return false;
      }
      return true;
    },
    [events, notify]
  );

  const setEventStatus = useCallback(
    (e, team_status) =>
      updateEvent(e.id, { team_status, status_by: me || null, status_at: new Date().toISOString() }),
    [updateEvent, me]
  );

  const addEvent = useCallback(
    async (row) => {
      const { data, error: err } = await supabase.from(EVENTS).insert(row).select().single();
      if (err) {
        notify(`Couldn’t add event: ${err.message}`, 'error');
        return null;
      }
      setEvents((es) => [...es, withSectors(data)].sort((a, b) => (a.start_date || '').localeCompare(b.start_date || '')));
      return data;
    },
    [notify]
  );

  const fetchNotes = useCallback(async (ids) => {
    if (!ids.length) return [];
    const { data, error: err } = await supabase.from(NOTES).select('*').in('event_id', ids).order('created_at', { ascending: false });
    return err ? [] : data;
  }, []);

  const addNote = useCallback(
    async (note) => {
      const { data, error: err } = await supabase.from(NOTES).insert(note).select().single();
      if (err) {
        notify(`Couldn’t save note: ${err.message}`, 'error');
        return null;
      }
      return data;
    },
    [notify]
  );

  const deleteNote = useCallback(
    async (id) => {
      const { error: err } = await supabase.from(NOTES).delete().eq('id', id);
      if (err) notify(`Couldn’t delete note: ${err.message}`, 'error');
      return !err;
    },
    [notify]
  );

  const venueById = useMemo(() => Object.fromEntries(venues.map((v) => [v.id, v])), [venues]);

  const value = useMemo(
    () => ({ events, venues, venueById, status, error, load, ensure, updateEvent, setEventStatus, addEvent, fetchNotes, addNote, deleteNote }),
    [events, venues, venueById, status, error, load, ensure, updateEvent, setEventStatus, addEvent, fetchNotes, addNote, deleteNote]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Use inside Expos pages — triggers the first load. */
export function useExpos() {
  const ctx = useContext(Ctx);
  useEffect(() => ctx.ensure(), [ctx]);
  return ctx;
}

export const EVENT_STATUSES = [
  { key: 'new', label: 'New', tone: '', hint: 'Found by the collector — nobody has reviewed it yet' },
  { key: 'considering', label: 'Considering', tone: 'tag-amber', hint: 'Someone is evaluating it' },
  { key: 'selected', label: 'Selected', tone: 'tag-blue', hint: 'We want to take a stall' },
  { key: 'going', label: 'Going', tone: 'tag-red', hint: 'Booked / confirmed' },
  { key: 'went', label: 'Went', tone: 'tag-green', hint: 'Attended — add notes and real footfall' },
  { key: 'not_for_us', label: 'Irrelevant', tone: 'tag-muted', hint: 'Not useful or relevant for us — stays in the list, tagged Irrelevant' },
];
/** Team members who pick events up for enquiry (the "Picked by" dropdown). */
export const TEAM = ['Tejus', 'Sanchay', 'Suddershan', 'Parv'];

export const statusMeta = (k) => EVENT_STATUSES.find((s) => s.key === k) || EVENT_STATUSES[0];

export const EXPO_NICHES = [
  'Retail & FMCG', 'Pharma & healthcare', 'Hardware & building materials', 'Electricals & electronics', 'Partner acquisition', 'Mobile, IT & tech', 'Computer dealer associations',
  'Textiles, apparel & footwear', 'Jewellery', 'Auto & auto parts', 'Food, beverage & HoReCa', 'Furniture & home décor',
  'Gifts, stationery & toys', 'Agriculture & agri-inputs', 'Manufacturing, machinery & packaging', 'MSME, franchise & business',
  'Beauty & personal care', 'Weddings & consumer shows', 'Real estate', 'Education & careers', 'Logistics & transport', 'Travel & tourism',
];

/** Footfall the team should see: their own number after attending, else the organiser's claim. */
export const bestFootfall = (e) => e.team_footfall ?? e.footfall ?? null;

/**
 * Sector groups used to filter events — Vyapar's own customer segments, in rank order (biggest user
 * base first; `share` is that segment's share of Vyapar users, used only to sort, never shown).
 * Each event is sorted into groups from its niches, listed industries and name.
 */
export const EXPO_SECTORS = [
  ['Kirana + FMCG Products + Fruits & Vegetables + Liquor Store', 'Kirana & FMCG', 16.9, ['Retail & FMCG'],
    /\b(kirana|grocery|groceries|fmcg|supermarkets?|hypermarkets?|retail\w*|fruits?|vegetables?|liquor|wines?|spirits|beer|packaged food|private label|consumer goods|dry ?fruits?|spices?|housewares?|homewares?|kitchenware|pooja|puja|hygien\w*|tobacco|cigars?|vape|nicotine|home ?life)\b/],
  ['Construction Materials + Hardware Store + Real Estate', 'Construction & hardware', 11.7, ['Hardware & building materials', 'Real estate', 'Furniture & home décor'],
    /\b(construct\w*|build\w*|cement|steel|tiles?|ceramics?|plywood|laminates?|hardware|sanitary ?ware|bath\w*|kitchens?|paints?|marble|granite|stone|glass|doors?|windows?|roofing|architect\w*|interiors?|real estate|property|realty|housing|infra\w*|furniture|home d[eé]cor|furnishing|d[eé]cor|\w*wood\w*|fasteners?|coatings?|earth\w*|conmac|imaarat|sthapatya|no.?dig)\b/],
  ['Computer & Software + Mobile & Accessories + Printing & Publishing + Advertising & Marketing', 'Computers, mobile & print', 10.1, ['Mobile, IT & tech', 'Computer dealer associations'],
    /\b(computers?|software|it|tech|infotech|mobiles?|smartphones?|telecom\w*|digital|print\w*|publish\w*|advertis\w*|marketing|signs?|signage|media|branding|gitex|ai|cloud|gaming|broadcast\w*|photo\w*|cameras?|content)\b/],
  ['Electrical & Electronics + CCTV & Security Systems + Repairing, Plumbing & Electrician', 'Electrical, CCTV & repair', 9.9, ['Electricals & electronics'],
    /\b(electric\w*|electronic\w*|cctv|ifsec|secutech|intersec|security|surveillance|safety|fire|lighting|led|cables?|wires?|switchgear|appliances?|plumb\w*|pumps?|hvac\w*|air ?condition\w*|repair\w*|av|audio|sound|infocomm)\b/],
  ['Garments & Hosiery + Footwear + Tailoring & Boutique', 'Garments & footwear', 6.6, ['Textiles, apparel & footwear'],
    /\b(garments?|hosiery|apparel|textiles?|fabrics?|yarn|fashion|clothing|footwear|shoes?|leather|tailor\w*|boutiques?|sarees?|denim|\w*knit\w*|yarn\w*|intimasia|lingerie)\b/],
  ['Automobiles & Auto Parts + Transport & Logistics + Tours & Travels', 'Auto, transport & travel', 6.1, ['Auto & auto parts', 'Logistics & transport', 'Travel & tourism'],
    /\b(auto\w*|vehicles?|motor\w*|cars?|bikes?|two.?wheelers?|tyres?|ev|logistic\w*|transport\w*|cargo|freight|warehous\w*|trucks?|supply chain|travel|tours?|tourism|aviation|aircraft|airports?|aero\w*|boats?|marine|\w*rail\w*|metro|evexpo)\b/],
  ['Agriculture & Farming + Chemicals & Fertilizers + Dairy & Poultry + Nursery & Plants + Pet Store', 'Agri, chemicals & dairy', 5.2, ['Agriculture & agri-inputs'],
    /\b(agri\w*|farm\w*|tractors?|seeds?|fertili[sz]\w*|pesticides?|agrochem\w*|chemicals?|dairy|poultry|livestock|fisher\w*|aqua\w*|nurser(y|ies)|plants?|gardens?|gardening|horticultur\w*|pets?|veterinar\w*|equestrian|agro\w*|grains?|graintech|\w*chem\w*)\b/],
  ['Pharmacy & Medical', 'Pharmacy & medical', 4.7, ['Pharma & healthcare'],
    /\b(pharma\w*|medic\w*|health\w*|hospitals?|dental|labs?|laborator\w*|diagnostic\w*|ayur\w*|ayush|surgical|drugs?|chemists?|cphi|optical|ophthalm\w*|neurolog\w*|\w*health\w*)\b/],
  ['Restaurant & Hotel + Sweet Shop & Bakery', 'Restaurant, hotel & bakery', 4.6, ['Food, beverage & HoReCa'],
    /\b(restaurants?|hotels?|horeca|hospitality|catering|bakery|bakers|sweets?|confectioner\w*|cafes?|coffee|food ?service|aahar|gulfood|gulfhost|\w*food\w*|beverages?|bak\w*|mithai|namkeen|khadhya|khurak)\b/],
  ['Industrial Machinery & Equipment', 'Industrial machinery', 3.2, ['Manufacturing, machinery & packaging'],
    /\b(machine\w*|machinery|industr\w*|engineering|manufactur\w*|automation|tools?|cnc|welding|metals?|foundry|robotics?|equipment|compressors?|valves?|mro|tubes?|pipes?|engi\w*|carbon|castings?|foundr\w*|die|mould\w*|mining|cranes?)\b/],
  ['Fashion Accessories & Cosmetics + Jewellery + Salon & Spa', 'Jewellery, cosmetics & salon', 3.1, ['Jewellery', 'Beauty & personal care'],
    /\b(jewel\w*|gems?|gold|diamonds?(?! jubilee)|cosmetics?|beauty|salons?|spa|perfumes?|fragrances?|watches|accessories|bridal)\b/],
  ['Books & Stationery + Gifts & Toys + Musical Instruments', 'Books, gifts & toys', 2.8, ['Gifts, stationery & toys'],
    /\b(books?|stationery|gifts?|toys?|music\w*|instruments?|paperworld|handicrafts?|crafts?|novelt(y|ies)|baby|kids|children|maternity)\b/],
  ['Accounting & CA + Legal & Financial + Coaching & Training + Manpower & HR + Renting & Leasing + Laundry + NGO', 'CA, finance, training & services', 2.6, ['Education & careers'],
    /\b(account\w*|chartered|icai|ca|tax\w*|gst\w*|refresher course|practitioners?|audit\w*|legal|law|lawyers?|finance|financial|fintech|bank\w*|insurance|invest\w*|forex|coaching|training|educat\w*|careers?|universit\w*|schools?|hr|manpower|recruit\w*|staffing|rental|leasing|laundr\w*|dry ?clean\w*|ngos?|csr|partners: tp|study|mba|masters|didac|admissions?|tawdeef)\b/],
  ['Solar & Renewable Energy + Oil & Gas + Petrol Pumps', 'Solar, oil & gas', 2.5, [],
    /\b(solar|renewables?|energy|power|wind|batter(y|ies)|oil|gas|petro\w*|fuels?|lubricants?|hydrogen|intersolar|charging)\b/],
  ['Packaging & Plastic Products + Paper Products + Scrap & Recycling', 'Packaging, paper & recycling', 2.3, [],
    /\b(packag\w*|pack|plast\w*|polymers?|paper|cartons?|corrugat\w*|labels?|scrap|recycl\w*|waste\w*|bioplast\w*)\b/],
].map(([name, short, share, niches, re]) => ({ name, short, share, niches, re }));

export const sectorShort = (name) => EXPO_SECTORS.find((x) => x.name === name)?.short || name;
/**
 * Share of Vyapar users in the event's main (strongest-matching) sector, for "Top sectors first".
 * With sectors picked in the filter, only those count — so the bigger crowd decides within them.
 */
export const sectorScore = (e, picked = []) => {
  const pool = picked.length ? (e.sectors || []).filter((n) => picked.includes(n)) : (e.sectors || []).slice(0, 1);
  return Math.max(0, ...pool.map((n) => EXPO_SECTORS.find((x) => x.name === n)?.share || 0));
};

// Score each group: the event's name counts most, each listed industry that matches counts a little
// (directories attach long generic lists), curated niches from hand-researched events count fully.
// Keep up to 3 groups that score at least 2.
function withSectors(e) {
  // events added through "Add event" carry their groups directly
  const chosen = (e.industries || []).filter((x) => EXPO_SECTORS.some((g) => g.name === x));
  if (chosen.length) return { ...e, sectors: chosen };
  const name = String(e.name || '').toLowerCase();
  const listed = (e.industries || []).map((x) => String(x).toLowerCase());
  const curated = /^(assoc|partner):/.test(e.dedupe_key || '');
  const scored = EXPO_SECTORS.map((g) => {
    let score = g.re.test(name) ? 3 : 0;
    // hand-researched events list only a few, deliberate industries
    score += listed.filter((x) => g.re.test(x)).length * (curated ? 3 : 1);
    // the daily refresh's niches also read the description, so they're a weak hint on their own
    if (g.niches.some((n) => e.niches?.includes(n))) score += curated ? 3 : 0.5;
    return { name: g.name, score };
  });
  const sectors = scored.filter((x) => x.score >= 2).sort((a, b) => b.score - a.score).slice(0, 3).map((x) => x.name);
  return { ...e, sectors };
}

// PROVEN-FIT-START
// "Proven fit": upcoming India events that look like our 2026 winners (BVM, Global Maratha,
// AutoTechnicia) — visitors who already own a trading business, a big business crowd or a
// traders'/community body behind it, 3+ days. Hand-tagged events ("Proven fit" niche) always count.
const FIT_TRADE = /\b(trad(e|ers?|ing)|vyapa+r\w*|vyapari|dealers?|distribut\w*|wholesal\w*|retail\w*|kirana|fmcg|grocery|aftermarket|auto ?parts|spare|garages?|automechanika|autotechnicia|tyres?|hardware|sanitary|plumbing|electricals?|mobiles?|accessor\w*|mithai|namkeen|sweets|bakery|stationery|gifts?|toys?|textiles?|garments?|apparel|footwear|jewel\w*|furniture|msme|udyog\w*|udyojak|business expo|mahotsav|bazaar|mela|shopping)\b/i;
const FIT_BODY = /\b(associations?|cait|sangh|samaj|udyojak|merchants|vyapari|mandal|confederation|traders)\b/i;
const FIT_NOT = /\b(engineer\w*|students?|universit\w*|education|admissions?|farmers?|krishi|agri\w*|architect\w*|franchise|investors?|conference|summit|congress|seminar|forum|awards?|medical|pharma\w*|dental|healthcare|startup\w*|art|music|concert|film|marathon|wedding|bridal|machine\w*|machinery|industrial|manufactur\w*|automation|chemicals?|plastics?|packaging|printing|steel|pipes?|oil|gas|solar|energy|defen[cs]e|aero\w*|mining|electronics? ?(design|engineering)|semicon\w*|virtual|battery|batteries|stone\w*|amusement|fasteners?|elecrama|mandapam)\b/i;
// Series we exhibited at in 2026 that didn't pay back: never "Proven fit".
const FIT_WEAK_SERIES = /\b(krishithon|intext|efy|cei|frex|fro ?expo|franchise|pap expo|sign (and|&) graphic|bharat food)\b/i;
export function isProvenFit(e) {
  const today = new Date().toISOString().slice(0, 10);
  const end = e.end_date || e.start_date;
  if (end && end < today) return false; // upcoming only
  if (e.niches?.includes('Proven fit')) return true; // hand-picked, incl. recurring events with dates not out yet
  if (!end) return false;
  if (FIT_WEAK_SERIES.test(e.name)) return false;
  if (e.country !== 'India' || !e.start_date || !e.end_date) return false;
  const days = (Date.parse(e.end_date) - Date.parse(e.start_date)) / 864e5 + 1;
  if (days < 3 || days > 20) return false;
  const text = `${e.name} ${(e.industries || []).join(' ')}`;
  if (!FIT_TRADE.test(text) || FIT_NOT.test(e.name)) return false;
  const ff = e.team_footfall ?? e.footfall;
  return ff >= 15000 || FIT_BODY.test(`${e.organiser || ''} ${e.name}`);
}
// PROVEN-FIT-END
