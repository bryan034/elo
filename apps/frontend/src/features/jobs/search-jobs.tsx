"use client";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { CardSkeleton, PageTitle } from '@/components/ui/workspace-ui';
import { useProfile } from '@/features/profile/profile-provider';
import { JobsError, listApplications, saveApplication, type Application } from '@/lib/api/jobs';
import { onWorkspaceChanged } from '@/lib/workspace-events';
import { APPLICATION_RECORDED } from './application-check';
import { ApplicationDialog } from './application-dialog';
import { FindJobs } from './find-jobs';
import { explain, statuses } from './job-labels';
import { Tracker } from './tracker';
import '@/styles/jobs.css';

const tabs = [
  { id: 'find-jobs', label: 'Find jobs' },
  { id: 'saved-jobs', label: 'Saved' },
  { id: 'applications', label: 'Applications' },
] as const;
type Tab = typeof tabs[number]['id'];

export type JobsActions = {
  token: string;
  accountId: string;
  tracked: Map<string, Application>;
  save: (posting: { id: string; title: string }) => Promise<void>;
  apply: (id: string) => void;
  remember: (item: Application, message?: string) => void;
  recover: (error: unknown) => void;
  goTo: (tab: Tab) => void;
};

export function SearchJobs() {
  const { account, token } = useProfile();
  if (process.env.NEXT_PUBLIC_ELO_PRODUCTION === '1' || !account || !token) return null;
  return <Jobs key={`${account.id}:${token}`} accountId={account.id} token={token} />;
}

function Jobs({ accountId, token }: { accountId: string; token: string }) {
  const [tab, setTab] = useState<Tab>('find-jobs');
  const [items, setItems] = useState<Application[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [applying, setApplying] = useState<string>();
  const loadRequest = useRef<AbortController | null>(null);
  const hasChosenTab = useRef(false);
  const tracked = useMemo(() => new Map(items.map(item => [item.posting_id, item])), [items]);
  const saved = items.filter(item => item.status === 'saved');
  const applications = items.filter(item => item.status !== 'saved');

  function goTo(id: Tab) {
    hasChosenTab.current = true;
    setTab(id);
    setMessage('');
    history.replaceState(null, '', '#' + id);
    document.getElementById('tab-' + id)?.focus();
  }

  const syncTab = useEffectEvent(() => {
    const target = tabs.find(item => '#' + item.id === location.hash)?.id ?? 'find-jobs';
    if (target === 'saved-jobs' && !saved.length && applications.length) {
      history.replaceState(null, '', '#applications');
      setTab('applications');
    } else setTab(target);
  });

  useEffect(() => {
    const sync = () => {
      hasChosenTab.current = false;
      syncTab();
    };
    if (!hasChosenTab.current) syncTab();
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('popstate', sync);
    };
  }, [loaded]);

  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next: Record<string, number> = {
      ArrowRight: (index + 1) % tabs.length, ArrowLeft: (index + tabs.length - 1) % tabs.length,
      Home: 0, End: tabs.length - 1
    };
    if (next[event.key] === undefined) return;
    event.preventDefault();
    goTo(tabs[next[event.key]].id);
  }

  const refresh = useCallback((keepError = false) => {
    loadRequest.current?.abort();
    const request = new AbortController();
    loadRequest.current = request;
    listApplications(token, request.signal).then(rows => {
      if (request.signal.aborted) return;
      setItems(rows);
      setLoaded(true);
      if (!keepError) setError('');
    }).catch(problem => {
      if (!request.signal.aborted) setError(explain(problem));
    });
  }, [token]);

  const remember = useCallback((item: Application, feedback = '') => {
    setItems(previous => {
      const current = previous.find(other => other.id === item.id);
      if (current && current.version > item.version) return previous;
      return [item, ...previous.filter(other => other.id !== item.id)];
    });
    setError('');
    setMessage(feedback);
    if (!loaded) refresh();
    else loadRequest.current?.abort();
  }, [loaded, refresh]);

  useEffect(() => {
    refresh();
    const unsubscribe = onWorkspaceChanged('jobs', () => refresh());
    return () => { unsubscribe(); loadRequest.current?.abort(); };
  }, [refresh]);

  useEffect(() => {
    function recorded(event: Event) {
      const detail = (event as CustomEvent<{ accountId: string; application: Application }>).detail;
      if (detail.accountId === accountId) remember(detail.application, 'Added to Applications as self-reported.');
    }
    window.addEventListener(APPLICATION_RECORDED, recorded);
    return () => window.removeEventListener(APPLICATION_RECORDED, recorded);
  }, [accountId, remember]);

  function recover(problem: unknown) {
    setError(explain(problem));
    setMessage('');
    if (problem instanceof JobsError && [404, 409].includes(problem.status)) refresh(true);
  }

  async function save(posting: { id: string; title: string }) {
    try {
      const item = await saveApplication(token, posting.id);
      remember(item, item.status === 'saved' ? `Saved ${posting.title}.` : `${posting.title} is already in Applications.`);
    } catch (problem) { recover(problem); }
  }

  function removed(item: Application) {
    loadRequest.current?.abort();
    setItems(previous => previous.filter(other => other.id !== item.id));
    setMessage(`Removed ${item.snapshot.title}.`);
    setError('');
  }

  const actions = { token, accountId, tracked, save, apply: setApplying, remember, recover, goTo };
  return <section className="page on jobs">
    <PageTitle title="Search Jobs" info="Singapore listings come from public employer boards. Check the full posting before applying. Only the local test employer accepts applications in elo.">
      {loaded && <span className="jobs-count">{items.length} tracked</span>}
    </PageTitle>
    <div className="jobs-tabs" role="tablist" aria-label="Jobs">
      {tabs.map(({ id, label }, index) => <button key={id} id={'tab-' + id} type="button" role="tab" aria-controls={id}
        aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} onClick={() => goTo(id)} onKeyDown={event => move(event, index)}>
        {label}{loaded && id !== 'find-jobs' && <span aria-hidden="true">{id === 'saved-jobs' ? saved.length : applications.length}</span>}
      </button>)}
    </div>
    {error && <div className="jobs-feedback" role="alert"><p>{error}</p>
      <button type="button" className="btn ghost sm" onClick={() => refresh()}>Refresh tracker</button></div>}
    {message && <p className="jobs-notice" role="status">{message}</p>}
    <div role="tabpanel" id="find-jobs" aria-labelledby="tab-find-jobs" hidden={tab !== 'find-jobs'}>
      <FindJobs actions={actions} />
    </div>
    {(['saved-jobs', 'applications'] as const).map(id => <div key={id} role="tabpanel" id={id} aria-labelledby={'tab-' + id} hidden={tab !== id}>
      {tab === id && (loaded
        ? <Tracker saved={id === 'saved-jobs'} items={id === 'saved-jobs' ? saved : applications} actions={actions} removed={removed} />
        : !error && <CardSkeleton label="Loading tracked jobs" />)}
    </div>)}
    {applying && <ApplicationDialog token={token} postingId={applying} close={() => setApplying(undefined)}
      refresh={refresh} onResult={item => remember(item)} view={item => {
        setApplying(undefined);
        goTo(item.status === 'saved' ? 'saved-jobs' : 'applications');
        setMessage(`${item.snapshot.title} • ${statuses[item.status]}`);
      }} />}
  </section>;
}
