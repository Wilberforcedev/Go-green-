import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FormEvent } from 'react';
import { Download, FileText, Leaf, Plus, ShieldCheck, Users } from 'lucide-react';

type Pillar = 'Environment' | 'Social' | 'Governance';
type Indicator = { id: string; pillar: Pillar; name: string; unit: string; guidance: string };

type EvidenceRecord = {
  id: string;
  pillar: Pillar;
  indicator: string;
  period: string;
  value: number;
  unit: string;
  evidence: string;
  createdAt: string;
  revision?: string;
};

type ESGUser = { id: string; display_name: string; email: string; role: 'participant' | 'organizer' };
type ESGApiRecord = {
  revision: string;
  id: string; indicator_id: string; pillar: Pillar; indicator: string;
  period: string; value: number; unit: string; evidence: string; created_at: string;
};

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

function mapApiRecord(record: ESGApiRecord): EvidenceRecord {
  return { ...record, createdAt: record.created_at };
}

async function fetchApiRecords(baseUrl: string): Promise<EvidenceRecord[]> {
  const response = await fetch(baseUrl + '/api/esg/records', { credentials: 'include' });
  if (!response.ok) throw new Error('Could not load ESG records from the API.');
  const payload = await response.json() as { records: ESGApiRecord[] };
  return payload.records.map(mapApiRecord);
}

async function getApiError(response: Response, fallback: string): Promise<string> {
  try {
    const payload = await response.json() as { detail?: string };
    return typeof payload.detail === 'string' ? payload.detail : fallback;
  } catch {
    return fallback;
  }
}

const indicators: Indicator[] = [
  { id: 'seedlings', pillar: 'Environment', name: 'Native seedlings planted', unit: 'seedlings', guidance: 'Record the number planted and keep an organizer or activity record.' },
  { id: 'waste', pillar: 'Environment', name: 'Waste collected and sorted', unit: 'kg', guidance: 'Use a weighed total and note where the clean-up took place.' },
  { id: 'energy', pillar: 'Environment', name: 'Clean-energy learning sessions', unit: 'sessions', guidance: 'Count sessions delivered; report energy access separately when it is measured.' },
  { id: 'participants', pillar: 'Social', name: 'Community participation', unit: 'people', guidance: 'Use an aggregate attendance count. Do not enter participant names.' },
  { id: 'learning', pillar: 'Social', name: 'People completing a learning session', unit: 'people', guidance: 'Count attendance only when the organizer has confirmed it.' },
  { id: 'accessibility', pillar: 'Social', name: 'Activities with access support', unit: 'activities', guidance: 'Describe the access support offered without collecting sensitive personal data.' },
  { id: 'checkins', pillar: 'Governance', name: 'Activities with organizer-confirmed attendance', unit: 'activities', guidance: 'Use the event check-in record as the source.' },
  { id: 'safety', pillar: 'Governance', name: 'Activities with a safety briefing recorded', unit: 'activities', guidance: 'Keep a dated organizer checklist or activity record.' },
  { id: 'complaints', pillar: 'Governance', name: 'Feedback cases closed within the stated target', unit: 'cases', guidance: 'Report an aggregate count only. Never enter names or complaint details here.' },
];

const pillars: { name: Pillar; short: string; description: string; icon: typeof Leaf; tone: string }[] = [
  { name: 'Environment', short: 'E', description: 'Track practical environmental actions and the evidence behind them.', icon: Leaf, tone: 'bg-green-100 text-green-800 dark:bg-green-950/50 dark:text-lime-200' },
  { name: 'Social', short: 'S', description: 'Show participation, learning and access in community activities.', icon: Users, tone: 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-200' },
  { name: 'Governance', short: 'G', description: 'Record how activities are checked, documented and made accountable.', icon: ShieldCheck, tone: 'bg-violet-100 text-violet-800 dark:bg-violet-950/50 dark:text-violet-200' },
];

const STORAGE_KEY = 'green-mates-esg-draft-v1';

function loadRecords(): EvidenceRecord[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved.filter((item): item is EvidenceRecord =>
      item !== null && typeof item === 'object' &&
      typeof item.id === 'string' && typeof item.indicator === 'string' &&
      typeof item.period === 'string' && typeof item.value === 'number' &&
      typeof item.unit === 'string' && typeof item.evidence === 'string' &&
      ['Environment', 'Social', 'Governance'].includes(item.pillar)
    );
  } catch {
    return [];
  }
}

function csvCell(value: string | number): string {
  const text = String(value);
  const formulaSafe = typeof value === 'string' && ['=', '+', '-', '@', '\t', '\r'].some((prefix) => text.startsWith(prefix))
    ? "'" + text
    : text;
  return '"' + formulaSafe.replace(/"/g, '""') + '"';
}

function previousMonth(period: string) {
  if (!period || period === '0001-01') return '';
  const [year, month] = period.split('-').map(Number);
  if (month === 1) return String(year - 1).padStart(4, '0') + '-12';
  return period.slice(0, 5) + String(month - 1).padStart(2, '0');
}

function formatAmount(amount: number) {
  return amount.toLocaleString('en-GB', { maximumSignificantDigits: 15 });
}

export default function ESG() {
  const [records, setRecords] = useState<EvidenceRecord[]>(() => apiBaseUrl ? [] : loadRecords());
  const [editing, setEditing] = useState<EvidenceRecord | null>(null);
  const [previousForm, setPreviousForm] = useState({ indicatorId: '', period: '', value: '', evidence: '' });
  const [attendanceMonth, setAttendanceMonth] = useState(() =>
    new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 7));
  const [attendance, setAttendance] = useState<{
    participants: number; checkins: number; visits: number; existing: string[];
  } | null>(null);
  const [attendanceNote, setAttendanceNote] = useState('');
  const [reportMonth, setReportMonth] = useState('');
  const [missingOnly, setMissingOnly] = useState(false);
  const [selectedPillar, setSelectedPillar] = useState<Pillar | 'All'>('All');
  const [indicatorId, setIndicatorId] = useState(indicators[0].id);
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [value, setValue] = useState('');
  const [evidence, setEvidence] = useState('');
  const [message, setMessage] = useState('');
  const [apiUser, setApiUser] = useState<ESGUser | null>(null);
  const [authLoading, setAuthLoading] = useState(Boolean(apiBaseUrl));
  const [saving, setSaving] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState('');

  useEffect(() => {
    if (!apiBaseUrl) return;
    let active = true;
    const restoreSession = async () => {
      try {
        const response = await fetch(apiBaseUrl + '/api/auth/me', { credentials: 'include' });
        if (response.status === 401) return;
        if (!response.ok) throw new Error('Could not check the organizer session.');
        const payload = await response.json() as { user: ESGUser };
        if (!active) return;
        setApiUser(payload.user);
        if (payload.user.role === 'organizer') setRecords(await fetchApiRecords(apiBaseUrl));
      } catch {
        if (active) setAuthError('The shared ESG service is unavailable. Your records were not changed.');
      } finally {
        if (active) setAuthLoading(false);
      }
    };
    void restoreSession();
    return () => { active = false; };
  }, []);

  const selectedIndicator = indicators.find((item) => item.id === indicatorId) ?? indicators[0];
  const visibleIndicators = useMemo(
    () => selectedPillar === 'All' ? indicators : indicators.filter((item) => item.pillar === selectedPillar),
    [selectedPillar],
  );

  const filtered = records.filter(record =>
    (!reportMonth || record.period === reportMonth) &&
    (selectedPillar === 'All' || record.pillar === selectedPillar) &&
    (!missingOnly || !record.evidence.trim())
  );
  const priorMonth = previousMonth(reportMonth);
  const priorRecords = priorMonth ? records.filter(record =>
    record.period === priorMonth && (!missingOnly || !record.evidence.trim())
  ) : [];
  const withSource = filtered.filter(record => record.evidence.trim()).length;
  const canReport = !apiBaseUrl || (apiUser?.role === 'organizer' && !authLoading && !authBusy && !authError);
  const summary = visibleIndicators.map(indicator => {
    const entries = filtered.filter(record => record.indicator === indicator.name);
    const prior = priorRecords.filter(record => record.indicator === indicator.name);
    const sum = (items: EvidenceRecord[]) =>
      Number(items.reduce((acc, item) => acc + item.value, 0).toPrecision(15));
    const total = sum(entries);
    const before = sum(prior);
    return {
      indicator, total, before, count: entries.length, priorCount: prior.length,
      sourced: entries.filter(item => item.evidence.trim()).length,
      change: Number((total - before).toPrecision(12)),
    };
  });
  const hasReport = canReport && !saving && summary.some(row => row.count || row.priorCount);
  const scope = [reportMonth || 'All months', selectedPillar === 'All' ? 'All pillars' : selectedPillar,
    missingOnly ? 'Missing sources only' : 'All source statuses'].join(' · ');

  const saveRecords = (next: EvidenceRecord[]) => {
    setRecords(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      setMessage('Draft saved in this browser. It has not been reviewed or verified.');
    } catch {
      setMessage('This browser could not save the draft. Export your records before leaving this page.');
    }
  };

  const attendanceAction = async (key?: 'participants' | 'checkins') => {
    if (!apiUser || !canReport || saving || editing || (key && !attendance)) return;
    setSaving(true);
    setAttendanceNote('');
    try {
      const response = await fetch(apiBaseUrl + '/api/esg/attendance/' + (key ? 'import' : 'preview'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          organizer_id: apiUser.id, period: attendanceMonth,
          indicator_id: key, expected_count: key && attendance ? attendance[key] : undefined,
        }),
      });
      if (!response.ok) throw new Error(await getApiError(response, 'Could not load attendance. Check the reporting month and try again.'));
      const result = await response.json();
      if (key) {
        const draft = mapApiRecord(result.record);
        setRecords(current => [draft, ...current]);
        setReportMonth(attendanceMonth);
        setSelectedPillar('All');
        setMissingOnly(false);
        setAttendanceNote(draft.indicator + ' saved as an unverified draft for ' + attendanceMonth + '.');
      } else {
        setAttendance(result);
      }
    } catch (error) {
      setAttendance(null);
      setAttendanceNote(error instanceof Error ? error.message : 'Attendance unavailable. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (record: EvidenceRecord) => {
    const indicator = indicators.find(item => item.name === record.indicator);
    if (!indicator) {
      setMessage('This indicator is no longer available.');
      return;
    }
    setPreviousForm({ indicatorId, period, value, evidence });
    setEditing(record);
    setIndicatorId(indicator.id);
    setPeriod(record.period);
    setValue(String(record.value));
    setEvidence(record.evidence);
    setMessage('');
    document.getElementById('draft-editor')?.focus();
  };

  const finishEdit = () => {
    setEditing(null);
    setIndicatorId(previousForm.indicatorId);
    setPeriod(previousForm.period);
    setValue(previousForm.value);
    setEvidence(previousForm.evidence);
    setPreviousForm({ indicatorId: '', period: '', value: '', evidence: '' });
  };

  const addRecord = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || !canReport) return;
    const numericValue = Number(value);
    if (!Number.isFinite(numericValue) || numericValue < 0 || numericValue > 1_000_000_000) {
      setMessage('Enter a value between zero and 1,000,000,000.');
      return;
    }

    if (indicatorId !== 'waste' && !Number.isInteger(numericValue)) {
      setMessage('Use a whole number for this count.');
      return;
    }
    if (!/^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/.test(period)) {
      setMessage('Enter a reporting month in YYYY-MM format.');
      return;
    }
    const evidenceReference = evidence.trim();
    if (apiBaseUrl && apiUser?.role === 'organizer') {
      setMessage('');
      setSaving(true);
      try {
        const suffix = editing ? '/' + encodeURIComponent(editing.id) : '';
        const response = await fetch(apiBaseUrl + '/api/esg/records' + suffix, {
          method: editing ? 'PUT' : 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ revision: editing?.revision, indicator_id: indicatorId, period, value: numericValue, evidence: evidenceReference }),
        });
        if (!response.ok) throw new Error(await getApiError(response, 'Could not save the ESG record.'));
        const payload = await response.json() as { record: ESGApiRecord };
        const saved = mapApiRecord(payload.record);
        setRecords(current => editing
          ? current.map(item => item.id === saved.id ? saved : item)
          : [saved, ...current]);
        setMessage('Saved to your shared organizer account as an unverified draft.');
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'Could not save the ESG record.');
        return;
      } finally {
        setSaving(false);
      }
    } else {
      const record: EvidenceRecord = {
        id: editing?.id ?? crypto.randomUUID(),
        pillar: selectedIndicator.pillar,
        indicator: selectedIndicator.name,
        period,
        value: numericValue,
        unit: selectedIndicator.unit,
        evidence: evidenceReference,
        createdAt: editing?.createdAt ?? new Date().toISOString(),
      };
      saveRecords(editing
        ? records.map(item => item.id === record.id ? record : item)
        : [record, ...records]);
    }
    setAttendance(null);
    setAttendanceNote('');
    if (reportMonth) setReportMonth(period);
    if (selectedPillar !== 'All') setSelectedPillar(selectedIndicator.pillar);
    if (evidenceReference) setMissingOnly(false);
    if (editing) {
      finishEdit();
      return;
    }
    setValue('');
    setEvidence('');
  };

  const exportCsv = (aggregate = false) => {
    const rows = aggregate ? [
      ['Pillar', 'Indicator', 'Unit', 'Period', 'Total', 'Previous period', 'Previous total', 'Change',
        'Drafts', 'With source', 'Source filter', 'Status'],
      ...summary.map(({ indicator, total, count, priorCount, before, change, sourced }) => [
        indicator.pillar, indicator.name, indicator.unit, reportMonth || 'All months', count ? total : '',
        priorMonth, priorCount ? before : '', count && priorCount ? change : '', count, sourced,
        missingOnly ? 'Missing only' : 'All', 'Unverified draft',
      ]),
    ] : [
      ['Pillar', 'Indicator', 'Reporting period', 'Value', 'Unit', 'Evidence reference', 'Status'],
      ...filtered.map((record) => [record.pillar, record.indicator, record.period, record.value, record.unit, record.evidence, 'Draft - not verified']),
    ];
    const csv = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'go-green-mates-esg-' + (aggregate ? 'summary-' : 'draft-') + (reportMonth || 'all-months') + '.csv';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const removeRecord = async (id: string) => {
    if (apiBaseUrl && apiUser?.role === 'organizer') {
      setSaving(true);
      try {
        const response = await fetch(apiBaseUrl + '/api/esg/records/' + encodeURIComponent(id), {
          method: 'DELETE',
          credentials: 'include',
        });
        if (!response.ok) throw new Error(await getApiError(response, 'Could not remove the ESG draft.'));
        setRecords((current) => current.filter((record) => record.id !== id));
        setAttendance(null);
        setAttendanceNote('');
        setMessage('Draft removed from the shared organizer account.');
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'Could not remove the ESG draft.');
      } finally {
        setSaving(false);
      }
      return;
    }
    saveRecords(records.filter((record) => record.id !== id));
  };

  const signIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAuthBusy(true);
    setAuthError('');
    try {
      const response = await fetch(apiBaseUrl + '/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: authEmail, password: authPassword }),
      });
      if (!response.ok) throw new Error(await getApiError(response, 'Sign-in failed.'));
      const payload = await response.json() as { user: ESGUser };
      setApiUser(payload.user);
      if (payload.user.role !== 'organizer') {
        setRecords([]);
        setAuthError('This account is a participant. ESG records are available to organizer accounts.');
      } else {
        setRecords(await fetchApiRecords(apiBaseUrl));
      }
      setAuthPassword('');
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Sign-in failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const retryLoad = async () => {
    setAuthBusy(true);
    try {
      const drafts = await fetchApiRecords(apiBaseUrl);
      setRecords(drafts);
      setAuthError('');
    } catch {
      setAuthError('Unable to reload drafts. Check your connection or sign in again.');
    } finally {
      setAuthBusy(false);
    }
  };

  const signOut = async () => {
    setAuthBusy(true);
    let resultMessage = '';
    try {
      const response = await fetch(apiBaseUrl + '/api/auth/logout', { method: 'POST', credentials: 'include' });
      if (!response.ok) resultMessage = 'Sign-out could not be confirmed by the API.';
    } catch {
      resultMessage = 'The API is unavailable, so sign-out could not be confirmed.';
    }
    setReportMonth('');
    setMissingOnly(false);
    setSelectedPillar('All');
    setEditing(null);
    setPreviousForm({ indicatorId: '', period: '', value: '', evidence: '' });
    setAttendance(null);
    setAttendanceNote('');
    setApiUser(null);
    setRecords([]);
    setAuthBusy(false);
    setValue('');
    setEvidence('');
    setAuthEmail('');
    setAuthError(resultMessage);
    setMessage('');
  };

  const report = (
    <section className="bg-white p-4 text-slate-950">
      <p className="text-xs font-bold uppercase tracking-widest">Go Green Mates · Unverified draft</p>
      <h2 className="mt-2 text-2xl font-black">ESG activity summary</h2>
      <p className="my-2 text-sm">{scope}</p>
      <p className="mb-5 text-sm">{filtered.length} saved drafts · {withSource} with a source · {filtered.length - withSource} missing a source</p>
      <div className="overflow-x-auto print:overflow-visible">
        <table className="w-full text-right text-sm tabular-nums">
          <thead className="border-y-2 border-slate-800">
            <tr>
              <th scope="col" className="py-3 text-left">Indicator and unit</th>
              {priorMonth && <th scope="col" className="px-2">{priorMonth}</th>}
              <th scope="col" className="px-2">{reportMonth || 'Total'}</th>
              {priorMonth && <th scope="col" className="px-2">Change</th>}
              <th scope="col">With source / drafts</th>
            </tr>
          </thead>
          <tbody>
            {summary.map(({ indicator, total, count, before, priorCount, change, sourced }) =>
              <tr key={indicator.id} className="break-inside-avoid border-b border-slate-300">
                <th scope="row" className="py-2 pr-3 text-left font-medium">
                  <span className="block text-xs font-bold uppercase tracking-wide">{indicator.pillar}</span>
                  {indicator.name} ({indicator.unit})
                </th>
                {priorMonth && <td className="px-2">{priorCount ? formatAmount(before) : '—'}</td>}
                <td className="px-2 font-bold">{count ? formatAmount(total) : '—'}</td>
                {priorMonth && <td className="px-2">{count && priorCount ? (change > 0 ? '+' : '') + formatAmount(change) : '—'}</td>}
                <td>{count ? sourced + ' / ' + count : '—'}</td>
              </tr>)}
          </tbody>
        </table>
      </div>
      <p className="mt-4 text-xs leading-5">A dash means data is missing or a comparison is unavailable. A zero is a recorded figure.
        Source counts cover the selected period. A reference does not confirm accuracy. Participation may include repeat visits.</p>
      <p className="mt-2 text-xs">Prepared {new Date().toLocaleDateString('en-GB', { dateStyle: 'long' })} · {apiBaseUrl ? 'Organizer account' : 'Browser drafts'}</p>
    </section>
  );

  return (
    <div className="min-h-screen bg-[#f6f8f4] text-slate-900 dark:bg-gray-950 dark:text-white">
      <section className="relative overflow-hidden bg-[#123c2c] text-white">
        <div className="absolute inset-0 opacity-20" style={{ backgroundImage: 'radial-gradient(circle at 80% 20%, #b5e383 0, transparent 30%), radial-gradient(circle at 10% 100%, #4e9b68 0, transparent 38%)' }} />
        <div className="relative mx-auto max-w-7xl px-5 py-12 sm:px-8 sm:py-16">
          <div className="max-w-3xl">
            <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold uppercase tracking-[.16em] text-lime-200">
              <Leaf size={14} /> Go Green Mates · ESG reporting
            </div>
            <h1 className="text-4xl font-black tracking-tight sm:text-6xl">Make impact<br /><span className="text-lime-300">clear and accountable.</span></h1>
            <p className="mt-5 max-w-2xl text-base leading-7 text-green-50/85 sm:text-lg">
              Organize environmental, social and governance measures around community action. Record a figure only when you can point to its source.
            </p>
          </div>
          <div className="mt-9 grid gap-3 sm:grid-cols-3">
            <SummaryCard label={apiBaseUrl ? 'Shared draft records' : 'Browser draft records'} value={canReport ? String(records.length) : '—'} />
            <SummaryCard label="Pillars covered" value={canReport ? String(new Set(records.map((record) => record.pillar)).size) : '—'} />
            <SummaryCard label="Drafts with a source" value={canReport ? String(records.filter(record => record.evidence.trim()).length) : '—'} />
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-7xl px-5 py-10 sm:px-8">
        {apiBaseUrl && <section className="mb-8 rounded-2xl border border-slate-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900" aria-labelledby="shared-account-heading">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
            <div>
              <p className="text-xs font-bold uppercase tracking-widest text-green-700 dark:text-lime-300">Shared records</p>
              <h2 id="shared-account-heading" className="mt-1 text-xl font-black">Organizer account</h2>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600 dark:text-gray-400">Sign in to save ESG drafts to the API database so they are available across devices. Only organizer accounts can manage these records.</p>
            </div>
            {apiUser && <button type="button" disabled={authBusy || authLoading || saving} onClick={signOut} className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold dark:border-gray-700">Sign out</button>}
          </div>
          {authLoading ? <p className="mt-4 text-sm text-slate-500">Checking account session…</p> : apiUser ? <p className="mt-4 rounded-lg bg-slate-50 p-3 text-sm dark:bg-gray-800">{apiUser.display_name} · {apiUser.role === 'organizer' ? 'Organizer access' : 'Participant access only'}</p> : <form onSubmit={signIn} className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <label className="text-sm font-semibold">Email<input required type="email" autoComplete="username" value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 dark:border-gray-700 dark:bg-gray-950" /></label>
            <label className="text-sm font-semibold">Password<input required type="password" autoComplete="current-password" value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 dark:border-gray-700 dark:bg-gray-950" /></label>
            <button disabled={authBusy} className="rounded-xl bg-green-800 px-4 py-3 text-sm font-bold text-white disabled:opacity-60">{authBusy ? 'Signing in…' : 'Sign in'}</button>
          </form>}
          {authError && <p role="alert" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">{authError}</p>}
          {authError && apiUser?.role === 'organizer' && <button type="button" disabled={authBusy}
            onClick={retryLoad} className="mt-3 text-sm font-bold underline">Reload drafts</button>}
          {!apiUser && !authLoading && <p className="mt-3 text-xs text-slate-500">Need an organizer account? Create one in the <a href="#/impact" className="font-bold text-green-800 underline dark:text-lime-300">Impact Hub</a> using the private organizer invite code.</p>}
        </section>}

        {apiUser?.role === 'organizer' && canReport && (
          <section className="mb-8 rounded-2xl border border-green-200 bg-white p-5 dark:border-green-900 dark:bg-gray-900">
            <h2 className="text-xl font-black">Attendance from Impact Hub</h2>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600 dark:text-gray-300">
              Review confirmed check-ins for your activities by start month in East Africa Time (UTC+3).
              Demo activities and registrations without check-in are excluded.
            </p>
            <fieldset disabled={saving || !!editing} className="mt-4 min-w-0 disabled:opacity-60">
              <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
                event.preventDefault();
                void attendanceAction();
              }}>
                <label className="text-sm font-semibold">Activity month
                  <input required type="month" min="0002-01" max="9998-12" value={attendanceMonth}
                    onChange={event => {
                      setAttendanceMonth(event.target.value);
                      setAttendance(null);
                      setAttendanceNote('');
                    }}
                    className="mt-1 block rounded-lg border bg-transparent px-3 py-2 dark:border-gray-700" />
                </label>
                <button className="rounded-lg bg-green-800 px-4 py-2.5 text-sm font-bold text-white">
                  {attendance ? 'Refresh counts' : 'Preview attendance'}
                </button>
              </form>
              {attendance && (attendance.visits === 0 ?
                <p className="mt-4 text-sm" role="status">No confirmed visits for this month. No figures were added.</p> :
                <div className="mt-5">
                  <p role="status" className="text-sm">{attendance.visits} confirmed visits · Each participant account counts once across the month.</p>
                  <div className="mt-3 grid gap-4 sm:grid-cols-2">
                    {(['participants', 'checkins'] as const).map(key => {
                      const indicator = indicators.find(item => item.id === key);
                      if (!indicator) return null;
                      const exists = attendance.existing.includes(key) || records.some(record =>
                        record.period === attendanceMonth && record.indicator === indicator.name);
                      return <article key={key} className="rounded-xl bg-green-50 p-4 dark:bg-green-950">
                        <h3 className="font-bold">{indicator.name}</h3>
                        <p className="my-2 text-xl font-black">{formatAmount(attendance[key])} {indicator.unit}</p>
                        {exists ? <p className="text-sm">Already recorded for {attendanceMonth}. Review the reporting log before making corrections.</p> :
                          <button type="button" onClick={() => void attendanceAction(key)}
                            className="rounded-lg bg-green-800 px-3 py-2 text-sm font-bold text-white">
                            Save {indicator.unit} as draft
                          </button>}
                      </article>;
                    })}
                  </div>
                  <p className="mt-3 text-xs leading-5">Saved figures are snapshots. Later check-ins require a fresh preview and a manual correction to the draft.</p>
                </div>)}
            </fieldset>
            {editing && <p className="mt-3 text-sm">Finish editing the open draft before importing attendance.</p>}
            {attendanceNote && <p className="mt-3 text-sm font-semibold" role="status">{attendanceNote}</p>}
          </section>
        )}

        <section aria-labelledby="pillars-heading">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <p className="text-sm font-bold uppercase tracking-[.16em] text-green-700 dark:text-lime-300">A practical starting point</p>
              <h2 id="pillars-heading" className="mt-2 text-3xl font-black tracking-tight">Three parts of ESG</h2>
            </div>
            <p className="max-w-xl text-sm leading-6 text-slate-600 dark:text-gray-400">This is an indicator framework for Go Green Mates. It does not claim certification or compliance with a reporting standard.</p>
          </div>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {pillars.map(({ name, short, description, icon: Icon, tone }) => (
              <article key={name} className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
                <div className="flex items-center gap-3">
                  <span className={'flex h-11 w-11 items-center justify-center rounded-xl text-lg font-black ' + tone}>{short}</span>
                  <div><h3 className="font-extrabold">{name}</h3><p className="text-xs text-slate-500">{records.filter((record) => record.pillar === name).length} draft records</p></div>
                  <Icon className="ml-auto text-slate-400" size={20} />
                </div>
                <p className="mt-4 text-sm leading-6 text-slate-600 dark:text-gray-400">{description}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="mt-8 rounded-2xl bg-white p-5 dark:bg-gray-900" aria-label="Report filters">
          <h2 className="text-xl font-black">Review draft figures</h2>
          <div className="mt-4 flex flex-wrap items-center gap-4">
            <label className="text-sm font-semibold">Month
              <select value={reportMonth} onChange={event => setReportMonth(event.target.value)}
                className="ml-2 rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-gray-700 dark:bg-gray-900">
                <option value="">All months</option>
                {[...new Set(records.map(record => record.period).concat(reportMonth ? [reportMonth] : []))].sort().reverse().map(month =>
                  <option key={month}>{month}</option>)}
              </select>
            </label>
              <label className="text-sm font-semibold">Pillar
                <select value={selectedPillar} onChange={(event) => setSelectedPillar(event.target.value as Pillar | 'All')} className="ml-2 rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-gray-700 dark:bg-gray-900">
                  <option>All</option>{pillars.map((pillar) => <option key={pillar.name}>{pillar.name}</option>)}
                </select>
              </label>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" checked={missingOnly} onChange={event => setMissingOnly(event.target.checked)} />
              Missing source only
            </label>
            <button className="text-sm font-bold underline" onClick={() => {
              setReportMonth(''); setSelectedPillar('All'); setMissingOnly(false);
            }}>Clear filters</button>
          </div>
          {canReport && <p role="status" className="mt-4 text-sm">
            Showing {filtered.length} of {records.length} drafts · {withSource} with a source.
            The indicator figures, log and CSV use these filters. Counts can include repeat participants.
            {reportMonth ? ' Comparisons use the same filters for the previous calendar month.' : ' Select a month to compare it with the previous month.'}
          </p>}
        </section>

        {createPortal(<div className="hidden print:block">
          <style>{'@media print { #root { display: none !important } body { background: white !important } }'}</style>
          {hasReport ? report : <p>No saved ESG figures available for this selection.</p>}
        </div>, document.body)}
        {hasReport && <section className="mt-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-900">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-extrabold">Share a summary</h2>
              <p className="text-sm text-slate-600 dark:text-gray-300">Saved totals only. Evidence references and account details stay private.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => exportCsv(true)} className="rounded-xl border px-4 py-3 text-sm font-bold">Summary CSV</button>
              <button onClick={() => window.print()} className="rounded-xl bg-green-800 px-4 py-3 text-sm font-bold text-white">Print or save PDF</button>
            </div>
          </div>
          <details className="mt-4">
            <summary className="cursor-pointer text-sm font-bold underline">Preview summary</summary>
            {report}
          </details>
        </section>}

        <section className="mt-8 grid gap-8 lg:grid-cols-[1.1fr_.9fr]">
          <div>
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
              <div><p className="text-sm font-bold uppercase tracking-[.16em] text-green-700 dark:text-lime-300">Measure and document</p><h2 className="mt-2 text-2xl font-black">Indicator library</h2></div>

            </div>
            <div className="mt-4 space-y-3">
              {summary.map(({ indicator, count, total, priorCount, before, change }) => {
                return <article key={indicator.id} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-900">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div><span className="text-xs font-bold uppercase tracking-wider text-green-700 dark:text-lime-300">{indicator.pillar}</span><h3 className="mt-1 font-extrabold">{indicator.name}</h3></div>
                    <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600 dark:bg-gray-800 dark:text-gray-300">{count ? count + ' draft record' + (count === 1 ? '' : 's') : 'No matching drafts'}</span>
                  </div>
                  <p className="mt-2 text-sm leading-6 text-slate-600 dark:text-gray-400">{indicator.guidance}</p>
                  <p className="mt-2 text-xs text-slate-500">{count ? <strong className="text-lg text-green-800 dark:text-lime-300">Draft sum · {formatAmount(total)} {indicator.unit}</strong> : indicator.unit}</p>
                  {priorMonth && canReport && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 text-sm dark:border-gray-700">
                    <span>{priorMonth} · {priorCount ? formatAmount(before) + ' ' + indicator.unit : 'No matching drafts'}</span>
                    {count > 0 && priorCount > 0 && <span className="rounded-lg bg-slate-100 px-3 py-1 font-semibold dark:bg-gray-800">
                      {change === 0 ? 'No change' : 'Change ' + (change > 0 ? '+' : '') + formatAmount(Number(change.toPrecision(12))) + ' ' + indicator.unit}
                    </span>}
                  </div>}
                </article>;
              })}
            </div>
          </div>

          <div className="space-y-6">
            {(!apiBaseUrl || apiUser?.role === 'organizer') ? <form id="draft-editor" tabIndex={-1} onSubmit={addRecord} className="scroll-mt-24 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-gray-800 dark:bg-gray-900">
              <fieldset disabled={saving || !canReport} className="min-w-0 disabled:opacity-60">
              <div className="flex items-center gap-3"><span className="rounded-xl bg-green-100 p-2.5 text-green-800 dark:bg-green-950/50 dark:text-lime-200"><Plus size={19} /></span><div><p className="text-xs font-bold uppercase tracking-widest text-green-700 dark:text-lime-300">{apiBaseUrl ? 'Shared draft' : 'Local draft'}</p><h2 className="text-xl font-black">{editing ? 'Edit ESG draft' : 'Add an ESG record'}</h2></div></div>
              <label className="mt-5 block text-sm font-semibold">Indicator
                <select value={indicatorId} onChange={(event) => setIndicatorId(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 dark:border-gray-700 dark:bg-gray-950">
                  {indicators.map((indicator) => <option key={indicator.id} value={indicator.id}>{indicator.pillar} · {indicator.name}</option>)}
                </select>
              </label>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="text-sm font-semibold">Reporting period<input required type="month" value={period} onChange={(event) => setPeriod(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 dark:border-gray-700 dark:bg-gray-950" /></label>
                <label className="text-sm font-semibold">Value ({selectedIndicator.unit})<input required type="number" min="0" max="1000000000" step={indicatorId === 'waste' ? 'any' : 1} value={value} onChange={(event) => setValue(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 dark:border-gray-700 dark:bg-gray-950" /></label>
              </div>
              <label className="mt-3 block text-sm font-semibold">Evidence reference <span className="font-normal text-slate-500">(optional)</span><input maxLength={240} value={evidence} onChange={(event) => setEvidence(event.target.value)} placeholder="For example: activity ID, dated register, or report title" className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 dark:border-gray-700 dark:bg-gray-950" /></label>
              <p className="mt-3 text-xs leading-5 text-slate-500">Use aggregate figures. Do not enter personal data, sensitive details, or confidential complaint information.</p>
              <button className="mt-4 inline-flex items-center gap-2 rounded-xl bg-green-800 px-4 py-3 text-sm font-bold text-white hover:bg-green-700"><Plus size={16} /> {saving ? 'Saving…' : editing ? 'Save changes' : 'Save draft record'}</button>
              {editing && <button type="button" className="ml-3 p-2 text-sm font-bold underline"
                onClick={() => { finishEdit(); setMessage(''); }}>Cancel edit</button>}
              </fieldset>
              {message && <p role="status" className="mt-3 rounded-lg bg-green-50 p-3 text-xs leading-5 text-green-900 dark:bg-green-950/40 dark:text-green-100">{message}</p>}
            </form> : <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-sm leading-6 text-slate-600 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300">Sign in with an organizer account above to add ESG records.</div>}

            <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900" aria-labelledby="records-heading">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2"><FileText size={18} className="text-green-700 dark:text-lime-300" /><h2 id="records-heading" className="text-lg font-black">Your reporting log</h2></div>
                <button type="button" onClick={() => exportCsv()} disabled={!filtered.length || !canReport} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-700"><Download size={14} /> CSV with references</button>
              </div>
              {filtered.length === 0 ? <p className="mt-3 rounded-xl border border-dashed border-slate-300 p-4 text-sm leading-6 text-slate-500 dark:border-gray-700">{authLoading || authBusy ? 'Loading account…' : authError && apiUser?.role === 'organizer' ? 'Drafts unavailable. Reload them above.' : apiBaseUrl && apiUser?.role !== 'organizer' ? 'Sign in with an organizer account to view shared records.' : records.length ? 'No drafts match these filters.' : 'Your first saved draft will appear here.'}</p> : <ul className="mt-4 space-y-3">
                {filtered.map((record) => <li key={record.id} className="rounded-xl bg-slate-50 p-4 dark:bg-gray-800">
                  <div className="flex items-start justify-between gap-3"><div><span className="text-xs font-bold uppercase tracking-wider text-green-700 dark:text-lime-300">{record.pillar} · {record.period}</span><p className="mt-1 font-bold">{record.indicator}</p><p className="mt-1 text-sm text-slate-600 dark:text-gray-300">{record.value} {record.unit}</p></div>
                  <div className="flex shrink-0 flex-col items-end gap-2">
                    <button type="button" disabled={authBusy || saving || !!editing}
                      aria-label={'Edit ' + record.indicator + ' for ' + record.period}
                      className="text-sm font-bold text-green-800 disabled:opacity-50 dark:text-lime-300"
                      onClick={() => startEdit(record)}>{editing?.id === record.id ? 'Editing' : 'Edit'}</button>
                    <button type="button" disabled={authBusy || saving || !!editing} onClick={() => {
                    if (window.confirm('Remove this draft for ' + record.period + '?')) void removeRecord(record.id);
                  }} className="text-xs font-semibold text-red-700 hover:underline dark:text-red-300" aria-label={'Remove ' + record.indicator}>Remove</button></div></div>
                  <p className="mt-2 break-words text-xs text-slate-500">{record.evidence ? 'Source: ' + record.evidence : 'No source reference added'} · Draft, not verified</p>
                </li>)}
              </ul>}
            </section>
          </div>
        </section>

        <aside className="mt-8 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm leading-6 text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
          <strong>Reporting note:</strong> {apiBaseUrl ? 'Organizer records are stored in the API database for the signed-in account, but remain unverified draft data. ' : 'Draft records are stored only in this browser and are not sent to Go Green Mates. '}The CSV export is a working record, not an audited ESG report. Verify each figure against its source before sharing it.
        </aside>
      </div>
    </div>
  );
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  return <div className="rounded-2xl border border-white/15 bg-white/10 p-4 backdrop-blur-sm"><p className="text-2xl font-black text-lime-200 sm:text-3xl">{value}</p><p className="mt-1 text-xs font-semibold text-green-50/75 sm:text-sm">{label}</p></div>;
}
