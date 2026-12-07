import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { AlertCircle, BadgeCheck, CalendarDays, Check, Leaf, Loader2, LogIn, LogOut, MapPin, Sprout, Users } from 'lucide-react';

type User = { id: string; display_name: string; email: string; role: 'participant' | 'organizer' };
type Activity = {
  id: string;
  title: string;
  description: string;
  category: string;
  place: string;
  starts_at: string;
  capacity: number;
  registered_count: number;
  created_by: string;
};
type Registration = {
  activity_id: string;
  status: 'registered' | 'attended';
  title: string;
  category: string;
  place: string;
  starts_at: string;
  checked_in_at: string | null;
};
type Attendee = {
  participant_id: string;
  display_name: string;
  email: string;
  status: 'registered' | 'attended';
  checked_in_at: string | null;
};
type AuditEvent = {
  action: 'registered' | 'cancelled' | 'checked_in';
  created_at: string;
  participant_name: string;
  actor_name: string;
};

const apiBase = import.meta.env.VITE_API_BASE_URL?.replace(/\/+$/, '');
const categories = ['Tree planting', 'Clean-ups', 'Learning', 'Clean energy'] as const;

async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (!apiBase) throw new Error('Set VITE_API_BASE_URL to connect to the shared service.');
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof result.detail === 'string' ? result.detail : `Request failed (${response.status})`);
  }
  return result as T;
}

function defaultStartTime(): string {
  const date = new Date();
  date.setDate(date.getDate() + 7);
  date.setHours(9, 0, 0, 0);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

const topics = [
  { title: 'Sorting waste at home', area: 'Waste reduction', detail: 'Separate food scraps, clean recyclables, and residual waste. Keep paper and plastic dry, and check what local collectors accept.', action: 'Start with three clearly labelled containers.', question: 'What should you do before placing packaging in a recycling container?', options: ['Keep it clean and check local collection rules', 'Mix it with food scraps', 'Assume every plastic type is accepted'], answer: 0, explanation: 'Clean, sorted materials are easier to reuse. Local collectors decide which materials they can accept.' },
  { title: 'Protecting wetlands', area: 'Water and biodiversity', detail: 'Wetlands store floodwater, filter runoff, and provide habitat. Avoid dumping waste, draining wetland edges, or planting species that do not belong there.', action: 'Join a local wetland clean-up or native planting day.', question: 'Which action helps protect a wetland?', options: ['Drain the edge for extra space', 'Keep waste and harmful chemicals out', 'Plant any fast-growing species'], answer: 1, explanation: 'Keeping pollution and dumping out protects water quality and the plants and animals that depend on the wetland.' },
  { title: 'Caring for young trees', area: 'Restoration', detail: 'Choose suitable native species, protect seedlings from trampling, and water them during dry spells while they establish.', action: 'Ask the organizer how seedlings will be monitored after planting.', question: 'What helps a newly planted seedling survive?', options: ['Leave it unprotected in a busy path', 'Water it during dry spells and monitor it', 'Plant it without checking whether the species is suitable'], answer: 1, explanation: 'Choosing an appropriate species and caring for it as it establishes improves the chance that it will survive.' },
  { title: 'Using solar safely', area: 'Clean energy', detail: 'Match a solar system to the appliances it must power. Use compatible batteries and controllers, and have wiring checked by a qualified installer.', action: 'List your essential appliances before choosing a system.', question: 'Before buying a solar system, what is a useful first step?', options: ['List the appliances and their power needs', 'Connect any battery that fits', 'Skip the charge controller'], answer: 0, explanation: 'Understanding your energy needs helps size the system and select compatible equipment. A qualified installer should check wiring.' },
  { title: 'Saving and protecting water', area: 'Water conservation', detail: 'Fix leaks, keep rubbish and chemicals away from drains and streams, and use water carefully during dry periods.', action: 'Check taps and storage tanks for leaks this week.', question: 'Which is a practical way to protect local water?', options: ['Pour chemicals into a roadside drain', 'Ignore a leaking tap', 'Keep rubbish and chemicals away from streams'], answer: 2, explanation: 'Drains may carry pollution to streams. Preventing leaks and keeping chemicals out helps conserve clean water.' },
];

export default function SharedImpactPortal() {
  const [user, setUser] = useState<User | null>(null);
  const [checkingSession, setCheckingSession] = useState(Boolean(apiBase));
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [activities, setActivities] = useState<Activity[]>([]);
  const [registrations, setRegistrations] = useState<Registration[]>([]);
  const [attendees, setAttendees] = useState<Attendee[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [selectedActivity, setSelectedActivity] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showTopics, setShowTopics] = useState(false);
  const [newActivity, setNewActivity] = useState({
    title: '', description: '', category: 'Tree planting', place: '', starts_at: defaultStartTime(), capacity: '20',
  });

  const refreshWorkspace = useCallback(async () => {
    if (!user) return;
    const [activityResult, registrationResult] = await Promise.all([
      apiRequest<{ activities: Activity[] }>('/api/activities'),
      apiRequest<{ registrations: Registration[] }>('/api/my/registrations'),
    ]);
    setActivities(activityResult.activities);
    setRegistrations(registrationResult.registrations);
  }, [user]);

  useEffect(() => {
    if (!apiBase) return;
    let active = true;
    apiRequest<{ user: User }>('/api/auth/me')
      .then(({ user: currentUser }) => { if (active) setUser(currentUser); })
      .catch((reason: unknown) => {
        if (active && reason instanceof Error && !reason.message.includes('Sign in required')) {
          setError(reason.message);
        }
      })
      .finally(() => { if (active) setCheckingSession(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!user) return;
    let active = true;
    refreshWorkspace().catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Could not load shared activities.');
    });
    return () => { active = false; };
  }, [refreshWorkspace, user]);

  const handleAuth = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (mode === 'register') {
        const result = await apiRequest<{ user: User }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            display_name: displayName,
            email,
            password,
            ...(inviteCode ? { organizer_invite_code: inviteCode } : {}),
          }),
        });
        setUser(result.user);
        setMessage(result.user.role === 'organizer' ? 'Organizer account created.' : 'Participant account created.');
      } else {
        const result = await apiRequest<{ user: User }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        setUser(result.user);
        setMessage(`Welcome back, ${result.user.display_name}.`);
      }
      setPassword('');
      setInviteCode('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  };

  const joinActivity = async (activityId: string) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await apiRequest(`/api/activities/${activityId}/registrations`, { method: 'POST' });
      setMessage('You are registered. The organizer will see your sign-up.');
      await refreshWorkspace();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not register for this activity.');
    } finally {
      setBusy(false);
    }
  };

  const cancelRegistration = async (activityId: string) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await apiRequest(`/api/activities/${activityId}/registrations`, { method: 'DELETE' });
      setMessage('Your registration was cancelled and the place is available again.');
      await refreshWorkspace();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not cancel this registration.');
    } finally {
      setBusy(false);
    }
  };

  const createActivity = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await apiRequest('/api/activities', {
        method: 'POST',
        body: JSON.stringify({
          ...newActivity,
          starts_at: new Date(newActivity.starts_at).toISOString(),
          capacity: Number(newActivity.capacity),
        }),
      });
      setMessage('Activity published to the shared list.');
      setNewActivity({ title: '', description: '', category: 'Tree planting', place: '', starts_at: defaultStartTime(), capacity: '20' });
      await refreshWorkspace();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not create this activity.');
    } finally {
      setBusy(false);
    }
  };

  const loadAttendees = async (activityId: string) => {
    setSelectedActivity(activityId);
    setAttendees([]);
    setAuditEvents([]);
    if (!activityId) return;
    setError('');
    try {
      const [registrationResult, auditResult] = await Promise.all([
        apiRequest<{ registrations: Attendee[] }>(`/api/activities/${activityId}/registrations`),
        apiRequest<{ events: AuditEvent[] }>(`/api/activities/${activityId}/audit`),
      ]);
      setAttendees(registrationResult.registrations);
      setAuditEvents(auditResult.events);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not load registrations.');
    }
  };

  const checkIn = async (participantId: string) => {
    if (!selectedActivity) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest(`/api/activities/${selectedActivity}/registrations/${participantId}/check-in`, { method: 'POST' });
      setMessage('Attendance confirmed.');
      await loadAttendees(selectedActivity);
      await refreshWorkspace();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not confirm attendance.');
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    setBusy(true);
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
      setUser(null);
      setActivities([]);
      setRegistrations([]);
      setAttendees([]);
      setAuditEvents([]);
      setMessage('You are signed out.');
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not sign out.');
    } finally {
      setBusy(false);
    }
  };

  if (!apiBase) {
    return <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
      <h2 className="text-xl font-extrabold">Shared accounts need the Python service</h2>
      <p className="mt-2 text-sm leading-6">Set <code>VITE_API_BASE_URL</code> in <code>.env.local</code>, start the API, and restart Vite to use accounts, shared registrations, and organizer check-in.</p>
    </div>;
  }

  if (checkingSession) {
    return <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-6 text-slate-600 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-300"><Loader2 className="animate-spin" size={20} /> Checking your session…</div>;
  }

  if (!user) {
    return <section className="grid gap-6 lg:grid-cols-[1fr_.8fr]">
      <div className="rounded-3xl bg-[#173d2d] p-7 text-white sm:p-9">
        <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs font-bold uppercase tracking-widest text-lime-200"><Users size={14} /> Shared community hub</span>
        <h2 className="mt-5 text-3xl font-black">Join the community</h2>
        <p className="mt-3 max-w-xl leading-7 text-green-50/80">Create an account to register for activities from any device. Organizers can publish events and check in registered participants.</p>
        <button onClick={() => setShowTopics(!showTopics)} className="mt-6 inline-flex items-center gap-2 rounded-xl border border-white/20 px-4 py-2.5 text-sm font-bold hover:bg-white/10"><Leaf size={16} /> Browse learning topics</button>
      </div>
      <form onSubmit={handleAuth} className="rounded-3xl border border-slate-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900 sm:p-8">
        <div className="flex gap-2 rounded-xl bg-slate-100 p-1 dark:bg-gray-800">
          {(['login', 'register'] as const).map((item) => <button type="button" key={item} onClick={() => { setMode(item); setError(''); }} className={`flex-1 rounded-lg px-3 py-2 text-sm font-bold capitalize ${mode === item ? 'bg-white text-green-900 shadow-sm dark:bg-gray-700 dark:text-lime-200' : 'text-slate-600 dark:text-gray-300'}`}>{item === 'login' ? 'Sign in' : 'Create account'}</button>)}
        </div>
        <h3 className="mt-6 text-2xl font-black">{mode === 'login' ? 'Welcome back' : 'Create your account'}</h3>
        {mode === 'register' && <label className="mt-4 block text-sm font-semibold">Name<input required minLength={2} maxLength={80} value={displayName} onChange={(event) => setDisplayName(event.target.value)} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 outline-none focus:border-green-700 dark:border-gray-700 dark:bg-gray-950" autoComplete="name" /></label>}
        <label className="mt-4 block text-sm font-semibold">Email<input required type="email" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 outline-none focus:border-green-700 dark:border-gray-700 dark:bg-gray-950" autoComplete="email" /></label>
        <label className="mt-4 block text-sm font-semibold">Password<input required minLength={mode === 'register' ? 12 : 1} type="password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 outline-none focus:border-green-700 dark:border-gray-700 dark:bg-gray-950" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />{mode === 'register' && <span className="mt-1 block text-xs font-normal text-slate-500">Use at least 12 characters.</span>}</label>
        {mode === 'register' && <label className="mt-4 block text-sm font-semibold">Organizer invite code <span className="font-normal text-slate-500">(optional)</span><input value={inviteCode} onChange={(event) => setInviteCode(event.target.value)} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-3 outline-none focus:border-green-700 dark:border-gray-700 dark:bg-gray-950" /></label>}
        {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-200">{error}</p>}
        {message && <p role="status" className="mt-4 rounded-xl bg-green-50 p-3 text-sm text-green-900 dark:bg-green-950/40 dark:text-green-100">{message}</p>}
        <button disabled={busy} className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-green-800 px-4 py-3 font-bold text-white hover:bg-green-700 disabled:opacity-60">{busy ? <Loader2 className="animate-spin" size={17} /> : <LogIn size={17} />}{mode === 'login' ? 'Sign in' : 'Create account'}</button>
        <p className="mt-4 text-xs leading-5 text-slate-500">Organizer accounts require the private invite code configured by the API operator. Keep that code private.</p>
      </form>
      {showTopics && <TopicCards />}
    </section>;
  }

  const ownActivities = activities.filter((activity) => activity.created_by === user.id);
  const registrationByActivity = new Map(registrations.map((registration) => [registration.activity_id, registration]));

  return <section className="space-y-6">
    <div className="flex flex-col justify-between gap-4 rounded-3xl bg-[#173d2d] p-6 text-white sm:flex-row sm:items-center sm:p-8">
      <div><span className="text-xs font-bold uppercase tracking-widest text-lime-200">Shared account</span><h2 className="mt-2 text-2xl font-black">Hello, {user.display_name}</h2><p className="mt-1 text-sm text-green-50/75">{user.email} · {user.role === 'organizer' ? 'Organizer' : 'Participant'}</p></div>
      <button onClick={signOut} disabled={busy} className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/20 px-4 py-2.5 text-sm font-bold hover:bg-white/10"><LogOut size={16} /> Sign out</button>
    </div>
    {error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-200">{error}</p>}
    {message && <p role="status" className="rounded-xl bg-green-50 p-4 text-sm text-green-900 dark:bg-green-950/40 dark:text-green-100">{message}</p>}

    <div className="flex flex-wrap items-end justify-between gap-4">
      <div><p className="text-sm font-bold uppercase tracking-widest text-green-700 dark:text-lime-300">From the community</p><h3 className="mt-1 text-2xl font-black">Shared activities</h3></div>
      <button onClick={() => setShowTopics(!showTopics)} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold dark:border-gray-700 dark:bg-gray-900"><Leaf size={16} /> {showTopics ? 'Hide topics' : 'Learning topics'}</button>
    </div>
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {activities.map((activity) => {
        const registration = registrationByActivity.get(activity.id);
        const full = activity.registered_count >= activity.capacity;
        return <article key={activity.id} className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
          <div className="flex items-start justify-between gap-3"><span className="rounded-full bg-green-50 px-3 py-1 text-xs font-bold text-green-800 dark:bg-green-950/40 dark:text-lime-200">{activity.category}</span>{registration?.status === 'attended' && <span className="inline-flex items-center gap-1 text-xs font-bold text-green-800 dark:text-lime-300"><BadgeCheck size={14} /> Attended</span>}</div>
          <h4 className="mt-3 text-lg font-extrabold">{activity.title}</h4>
          <p className="mt-2 text-sm leading-6 text-slate-600 dark:text-gray-400">{activity.description}</p>
          <div className="mt-4 space-y-2 text-xs text-slate-500"><p className="flex items-center gap-2"><CalendarDays size={14} />{formatDate(activity.starts_at)}</p><p className="flex items-center gap-2"><MapPin size={14} />{activity.place}</p><p className="flex items-center gap-2"><Users size={14} />{Math.max(activity.capacity - activity.registered_count, 0)} places remaining</p></div>
          {user.role === 'participant' && <button onClick={() => joinActivity(activity.id)} disabled={busy || Boolean(registration) || full || new Date(activity.starts_at) <= new Date()} className="mt-5 w-full rounded-xl bg-green-800 px-4 py-3 text-sm font-bold text-white disabled:bg-slate-100 disabled:text-slate-500 dark:disabled:bg-gray-800 dark:disabled:text-gray-400">{registration ? registration.status === 'attended' ? 'Attendance confirmed' : 'Registered' : full ? 'Activity full' : new Date(activity.starts_at) <= new Date() ? 'Registration closed' : 'Register for activity'}</button>}
          {user.role === 'organizer' && <p className="mt-5 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-gray-800 dark:text-gray-300">{activity.created_by === user.id ? 'Your activity' : 'Community activity'}</p>}
        </article>;
      })}
      {activities.length === 0 && <p className="rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-500">No shared activities have been published yet.</p>}
    </div>

    {user.role === 'participant' && <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900"><h3 className="text-lg font-extrabold">My registrations</h3>{registrations.length ? <ul className="mt-3 space-y-2">{registrations.map((registration) => { const upcoming = new Date(registration.starts_at) > new Date(); return <li key={registration.activity_id} className="flex flex-col justify-between gap-2 rounded-xl bg-slate-50 p-3 text-sm sm:flex-row sm:items-center dark:bg-gray-800"><div><p className="font-semibold">{registration.title} · {formatDate(registration.starts_at)}</p><span className="text-slate-500">{registration.status === 'attended' ? 'Attendance confirmed' : 'Registered'}</span></div>{registration.status === 'registered' && upcoming && <button disabled={busy} onClick={() => cancelRegistration(registration.activity_id)} className="rounded-lg border border-red-200 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:text-red-300 dark:hover:bg-red-950/30">Cancel registration</button>}</li>; })}</ul> : <p className="mt-2 text-sm text-slate-500">Your registrations will appear here.</p>}</div>}

    {user.role === 'organizer' && <div className="grid gap-5 lg:grid-cols-2">
      <form onSubmit={createActivity} className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
        <h3 className="text-lg font-extrabold">Publish an activity</h3>
        <label className="mt-4 block text-sm font-semibold">Title<input required minLength={4} maxLength={120} value={newActivity.title} onChange={(event) => setNewActivity({ ...newActivity, title: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 bg-transparent px-3 py-2.5 dark:border-gray-700" /></label>
        <label className="mt-3 block text-sm font-semibold">Description<textarea required minLength={10} maxLength={2000} value={newActivity.description} onChange={(event) => setNewActivity({ ...newActivity, description: event.target.value })} rows={3} className="mt-1 w-full rounded-lg border border-slate-200 bg-transparent px-3 py-2.5 dark:border-gray-700" /></label>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-semibold">Category<select value={newActivity.category} onChange={(event) => setNewActivity({ ...newActivity, category: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 dark:border-gray-700 dark:bg-gray-950">{categories.map((category) => <option key={category}>{category}</option>)}</select></label>
          <label className="text-sm font-semibold">Location<input required minLength={2} maxLength={160} value={newActivity.place} onChange={(event) => setNewActivity({ ...newActivity, place: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 bg-transparent px-3 py-2.5 dark:border-gray-700" /></label>
          <label className="text-sm font-semibold">Date and time<input required type="datetime-local" value={newActivity.starts_at} onChange={(event) => setNewActivity({ ...newActivity, starts_at: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 dark:border-gray-700 dark:bg-gray-950" /></label>
          <label className="text-sm font-semibold">Places<input required type="number" min={1} max={50000} value={newActivity.capacity} onChange={(event) => setNewActivity({ ...newActivity, capacity: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 bg-transparent px-3 py-2.5 dark:border-gray-700" /></label>
        </div>
        <button disabled={busy} className="mt-4 rounded-xl bg-green-800 px-4 py-3 text-sm font-bold text-white disabled:opacity-60">Publish activity</button>
      </form>
      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
        <h3 className="text-lg font-extrabold">Organizer check-in</h3>
        <label className="mt-3 block text-sm font-semibold">Your activity<select value={selectedActivity} onChange={(event) => loadAttendees(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 dark:border-gray-700 dark:bg-gray-950"><option value="">Choose an activity</option>{ownActivities.map((activity) => <option key={activity.id} value={activity.id}>{activity.title}</option>)}</select></label>
        <div className="mt-4 space-y-2">{attendees.map((attendee) => <div key={attendee.participant_id} className="flex flex-col justify-between gap-3 rounded-xl bg-slate-50 p-3 sm:flex-row sm:items-center dark:bg-gray-800"><div><p className="text-sm font-bold">{attendee.display_name}</p><p className="text-xs text-slate-500">{attendee.email} · {attendee.status === 'attended' ? 'Attendance confirmed' : 'Registered'}</p></div><button disabled={busy || attendee.status === 'attended' || !activities.find((activity) => activity.id === selectedActivity) || new Date(activities.find((activity) => activity.id === selectedActivity)?.starts_at ?? 0) > new Date()} onClick={() => checkIn(attendee.participant_id)} className="rounded-lg bg-green-800 px-3 py-2 text-xs font-bold text-white disabled:bg-slate-200 disabled:text-slate-500 dark:disabled:bg-gray-700 dark:disabled:text-gray-400">{attendee.status === 'attended' ? 'Checked in' : 'Confirm attendance'}</button></div>)}{selectedActivity && attendees.length === 0 && <p className="text-sm text-slate-500">No registrations for this activity yet.</p>}</div>
        {selectedActivity && <div className="mt-6 border-t border-slate-100 pt-4 dark:border-gray-800"><h4 className="text-sm font-extrabold">Recent activity history</h4>{auditEvents.length ? <ol className="mt-3 space-y-2">{auditEvents.slice(0, 8).map((event, index) => <li key={`${event.created_at}-${event.action}-${index}`} className="rounded-lg bg-slate-50 px-3 py-2 text-xs leading-5 dark:bg-gray-800"><span className="font-bold">{event.participant_name}</span> {event.action === 'registered' ? 'registered for the event' : event.action === 'cancelled' ? 'cancelled their registration' : `was checked in by ${event.actor_name}`}<span className="block text-slate-500">{formatDate(event.created_at)}</span></li>)}</ol> : <p className="mt-2 text-xs text-slate-500">Registration and attendance changes will appear here.</p>}</div>}
        <p className="mt-4 text-xs leading-5 text-slate-500">You can only see registrations for activities you created. Check-in opens after the activity start time.</p>
      </div>
    </div>}

    {showTopics && <TopicCards />}
    <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs leading-5 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">Accounts and event records are stored in the API database. This development service still needs production deployment, HTTPS, account recovery, rate limits, and database backups before it is used with real participants.</p>
  </section>;
}

function TopicCards() {
  const [openTopic, setOpenTopic] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [completed, setCompleted] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem('green-mates-learning-complete') ?? '[]');
      return Array.isArray(saved)
        ? saved.filter((title): title is string => typeof title === 'string' && topics.some((topic) => topic.title === title))
        : [];
    } catch {
      return [];
    }
  });

  const chooseAnswer = (title: string, answerIndex: number, isCorrect: boolean) => {
    setAnswers((current) => ({ ...current, [title]: answerIndex }));
    if (!isCorrect) return;
    setCompleted((current) => {
      const next = current.includes(title) ? current : [...current, title];
      try {
        localStorage.setItem('green-mates-learning-complete', JSON.stringify(next));
      } catch {
        // Learning stays usable when browser storage is unavailable.
      }
      return next;
    });
  };

  return <section className="rounded-2xl border border-green-100 bg-green-50/70 p-5 dark:border-green-900 dark:bg-green-950/20">
    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
      <div className="flex items-center gap-3"><span className="rounded-xl bg-green-100 p-2.5 text-green-800 dark:bg-green-900/50 dark:text-lime-200"><Sprout size={20} /></span><div><p className="text-xs font-bold uppercase tracking-widest text-green-700 dark:text-lime-300">Community learning</p><h3 className="text-xl font-black">Practical environmental topics</h3></div></div>
      <p className="rounded-full bg-white px-3 py-1.5 text-xs font-bold text-green-900 dark:bg-gray-900 dark:text-lime-200" aria-live="polite">{completed.length} of {topics.length} topics completed</p>
    </div>
    <p className="mt-3 text-sm text-slate-600 dark:text-gray-400">Open a topic, read the practical tip, and answer a quick question to check what you learned.</p>
    <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">{topics.map((topic) => {
      const isOpen = openTopic === topic.title;
      const isComplete = completed.includes(topic.title);
      const chosen = answers[topic.title];
      const answeredCorrectly = isComplete || chosen === topic.answer;
      return <article key={topic.title} className="overflow-hidden rounded-xl border border-green-100 bg-white dark:border-green-900 dark:bg-gray-900">
        <button type="button" aria-expanded={isOpen} onClick={() => setOpenTopic(isOpen ? null : topic.title)} className="w-full p-4 text-left transition hover:bg-green-50 dark:hover:bg-green-950/30">
          <span className="text-xs font-bold uppercase tracking-wider text-green-700 dark:text-lime-300">{topic.area}</span>
          <span className="mt-1 flex items-center justify-between gap-3 font-extrabold">{topic.title}<span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-bold uppercase ${isComplete ? 'bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-lime-200' : 'bg-slate-100 text-slate-600 dark:bg-gray-800 dark:text-gray-300'}`}>{isComplete ? 'Completed' : isOpen ? 'Close' : 'Explore'}</span></span>
          <span className="mt-2 block text-sm leading-6 text-slate-600 dark:text-gray-400">{topic.detail}</span>
          <span className="mt-3 flex gap-2 text-xs font-semibold text-green-900 dark:text-green-100"><Check size={14} className="mt-0.5 shrink-0" />{topic.action}</span>
        </button>
        {isOpen && <div className="border-t border-green-100 p-4 dark:border-green-900"><p className="text-sm font-extrabold">Quick check</p><p className="mt-1 text-sm leading-5 text-slate-600 dark:text-gray-300">{topic.question}</p><div className="mt-3 space-y-2">{topic.options.map((option, index) => {
          const selected = chosen === index;
          const correctSelection = selected && index === topic.answer;
          return <button key={option} type="button" disabled={isComplete} aria-pressed={selected} onClick={() => chooseAnswer(topic.title, index, index === topic.answer)} className={`w-full rounded-lg border px-3 py-2 text-left text-xs leading-5 transition disabled:cursor-default ${correctSelection ? 'border-green-600 bg-green-50 font-bold text-green-900 dark:bg-green-950/50 dark:text-green-100' : selected ? 'border-amber-400 bg-amber-50 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100' : 'border-slate-200 hover:border-green-500 hover:bg-green-50 dark:border-gray-700 dark:hover:bg-green-950/30'}`}>{option}</button>;
        })}</div>
          {chosen !== undefined && <p role="status" className={`mt-3 rounded-lg p-3 text-xs leading-5 ${answeredCorrectly ? 'bg-green-50 text-green-900 dark:bg-green-950/40 dark:text-green-100' : 'bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:text-amber-100'}`}>{answeredCorrectly ? `Correct. ${topic.explanation}` : 'Not quite. Try another answer.'}</p>}
        </div>}
      </article>;
    })}</div>
    <p className="mt-4 flex items-start gap-2 text-xs leading-5 text-slate-500"><AlertCircle size={14} className="mt-0.5 shrink-0" />Guidance is introductory. Follow local regulations and use qualified professionals for electrical, water-treatment, and other safety-critical work. Your topic progress is saved in this browser.</p>
  </section>;
}
