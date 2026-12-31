import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Icon } from '@/components/ui/icon';
import { CardSkeleton } from '@/components/ui/workspace-ui';
import { upgradeInstead } from '@/features/career/goal-limit';
import { useProfile } from '@/features/profile/profile-provider';
import { externalSearches, readJobFilters, searchJobs, type ExternalSearch, type FilterOption, type FilterOptions,
  type JobFilters, type Posting, type SearchResult } from '@/lib/api/jobs';
import { allowanceUsed } from '@/lib/api/premium';
import { loadGoal, useSection } from '@/lib/api/workspace-summary';
import { employerLink, explain, industries, jobTypes, workplaces } from './job-labels';
import { LiveRole, TestOpenings } from './job-postings';
import type { JobsActions } from './search-jobs';

const postedOptions = [
  ['any', 'Any time'], ['1', 'Past 24 hours'], ['7', 'Past 7 days'], ['30', 'Past 30 days'], ['custom', 'Choose dates']
];
const blank = { jobTypes: [] as string[], industries: [] as string[], workplace: '', company: '', posted: 'any', from: '', to: '' };
type Choices = typeof blank;

function searchFilters(keywords: string, choices: Choices, sort: JobFilters['sort']): JobFilters {
  return {
    q: keywords.trim() || undefined, sort, job_type: choices.jobTypes, industry: choices.industries,
    workplace: choices.workplace ? [choices.workplace] : [], company: choices.company ? [choices.company] : [],
    posted_within_days: /^\d+$/.test(choices.posted) ? Number(choices.posted) : undefined,
    posted_from: choices.posted === 'custom' ? choices.from : undefined,
    posted_to: choices.posted === 'custom' ? choices.to : undefined
  };
}

function useSearch(token: string, filters: JobFilters | null) {
  const [result, setResult] = useState<SearchResult>();
  const [sites, setSites] = useState<ExternalSearch[]>([]);
  const [loading, setLoading] = useState(false);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const nextPage = useRef<AbortController | null>(null);

  useEffect(() => {
    setResult(undefined);
    setSites([]);
    setError('');
    setMore(false);
    setLoading(Boolean(filters));
    if (!filters) return;
    const request = new AbortController();
    const signal = request.signal;
    searchJobs(token, filters, signal).then(data => {
      if (!signal.aborted) setResult(data);
    }).catch(problem => {
      if (!signal.aborted) setError(explain(problem));
    }).finally(() => { if (!signal.aborted) setLoading(false); });
    if (filters.q) {
      externalSearches(token, filters.q, signal).then(data => {
        if (!signal.aborted) setSites(data.filter(site => employerLink(site.url)));
      }).catch(() => {});
    }
    return () => {
      request.abort();
      nextPage.current?.abort();
      nextPage.current = null;
    };
  }, [token, filters]);

  async function loadMore() {
    if (!result?.next_cursor || !filters || nextPage.current) return;
    const request = new AbortController();
    nextPage.current = request;
    setMore(true);
    setError('');
    try {
      const page = await searchJobs(token, { ...filters, cursor: result.next_cursor }, request.signal);
      if (request.signal.aborted) return;
      const items = new Map([...result.items, ...page.items].map(item => [item.id, item]));
      setResult({ ...page, items: [...items.values()] });
    } catch (problem) {
      if (!request.signal.aborted) setError(explain(problem));
    } finally {
      if (nextPage.current === request) { nextPage.current = null; setMore(false); }
    }
  }

  return { result, loading, error, sites, more, loadMore };
}

export function FindJobs({ actions }: { actions: JobsActions }) {
  const { token } = actions;
  const { profile, account } = useProfile();
  const goal = useSection(loadGoal, token);
  const current = goal.state.status === 'ready' ? goal.state.data : null;
  const limited = account?.account_type !== 'premium' && allowanceUsed(current?.goal_allowance);
  const suggestions = useMemo(() => {
    if (!current?.goal) return [];
    const skills = [...current.goal.skills].sort((a, b) => Number(b.priority === 'required') - Number(a.priority === 'required'));
    return Array.from(new Set([current.goal.role, ...skills.map(skill => skill.name)])).filter(Boolean).slice(0, 4);
  }, [current]);
  const [keywords, setKeywords] = useState('');
  const [sort, setSort] = useState<'recommended' | 'newest'>('recommended');
  const [choices, setChoices] = useState<Choices>(blank);
  const [filters, setFilters] = useState<JobFilters | null>(null);
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<FilterOptions>();
  const [optionError, setOptionError] = useState('');
  const [retry, setRetry] = useState(0);
  const touched = useRef(false);
  const { result, sites, loading, more, error, loadMore } = useSearch(token, filters);
  const selected = choices.jobTypes.length + choices.industries.length + Number(!!choices.workplace)
    + Number(!!choices.company) + Number(choices.posted !== 'any');
  const draft = searchFilters(keywords, choices, sort);
  const changed = filters && JSON.stringify(draft) !== JSON.stringify(filters);

  useEffect(() => {
    if (!open || options) return;
    const controller = new AbortController();
    setOptionError('');
    readJobFilters(token, controller.signal).then(data => {
      if (!controller.signal.aborted) setOptions(data);
    }).catch(problem => { if (!controller.signal.aborted) setOptionError(explain(problem)); });
    return () => controller.abort();
  }, [token, open, retry, options]);

  useEffect(() => {
    if (touched.current || !current) return;
    touched.current = true;
    const type = current.goal?.employment_type;
    const suggested = type && type !== 'unknown' ? type : profile?.occupational_status === 'student' ? 'internship' : null;
    if (suggested) setChoices(previous => ({ ...previous, jobTypes: [suggested] }));
  }, [current, profile]);

  function change(next: Partial<Choices>) {
    touched.current = true;
    setChoices(previous => ({ ...previous, ...next }));
  }

  function clear() {
    touched.current = true;
    setKeywords('');
    setFilters(null);
    setChoices(blank);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    touched.current = true;
    setOpen(false);
    setFilters(draft);
  }

  return <>
    <form onSubmit={submit} className="jobs-discovery" aria-label="Search Singapore jobs">
      <div className="jobs-search-band">
        <div className="jobs-query">
          <label><Icon name="search" /><input aria-label="Job title or keywords" placeholder="Title, employer or skill"
            value={keywords} maxLength={120} onChange={event => setKeywords(event.target.value)} /></label>
          <span><Icon name="pin" />Singapore</span>
          <button className="btn jobs-submit">Find jobs</button>
        </div>
        {suggestions.length > 0 && <div className="jobs-goal" role="group" aria-label="Searches from your goal">
          <span>From your goal</span>
          {suggestions.map(term => <button key={term} type="button" onClick={() => setKeywords(term)}>{term}</button>)}
        </div>}
      </div>
      <div className="jobs-controls">
        <button type="button" className="btn ghost" aria-expanded={open} aria-controls="jobs-filters" onClick={() => setOpen(!open)}>
          <Icon name="filter" />Filters{selected > 0 && <span>{selected}</span>}
        </button>
        {choices.jobTypes.map(type => <button key={type} type="button" className="jobs-selection"
          onClick={() => change({ jobTypes: choices.jobTypes.filter(value => value !== type) })}>
          {jobTypes[type as keyof typeof jobTypes] ?? type}<span aria-hidden="true">×</span><span className="visually-hidden">Remove filter</span>
        </button>)}
        {(!!selected || !!keywords || !!filters) && <button type="button" className="jobs-text" onClick={clear}>Clear filters</button>}
        <label className="jobs-sort">Sort results
          <select value={sort} onChange={event => setSort(event.target.value as typeof sort)}>
            <option value="recommended">Recommended</option><option value="newest">Newest first</option>
          </select>
        </label>
      </div>
      <div id="jobs-filters" hidden={!open}>
        {open && <div className="jobs-facets">
          {optionError && <div role="alert" className="jobs-feedback">{optionError}
            <button type="button" className="btn ghost" onClick={() => setRetry(n => n + 1)}>Retry filters</button></div>}
          {!options && !optionError && <CardSkeleton label="Loading filters" />}
          {options && <>
            <CheckGroup legend="Job type" options={options.job_types} names={jobTypes} selected={choices.jobTypes} change={jobTypes => change({ jobTypes })} />
            <CheckGroup legend="Industry" options={options.industries} names={industries} selected={choices.industries} change={industries => change({ industries })} />
          </>}
          <div className="jobs-fields">
            <label>Date posted<select value={choices.posted} onChange={event => change({ posted: event.target.value })}>
              {postedOptions.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            </select></label>
            {choices.posted === 'custom' && <>
              <label>Posted from<input type="date" value={choices.from} max={choices.to || undefined} onChange={event => change({ from: event.target.value })} /></label>
              <label>Posted to<input type="date" value={choices.to} min={choices.from || undefined} onChange={event => change({ to: event.target.value })} /></label>
            </>}
            <label>Work arrangement<select value={choices.workplace} onChange={event => change({ workplace: event.target.value })}>
              <option value="">Any</option>{options?.workplaces.map(o => <option key={o.value} value={o.value}>{workplaces[o.value as keyof typeof workplaces] ?? o.value} ({o.count})</option>)}
            </select></label>
            <label>Employer<select value={choices.company} onChange={event => change({ company: event.target.value })}>
              <option value="">Any</option>{options?.companies.map(o => <option key={o.value} value={o.value}>{o.value} ({o.count})</option>)}
            </select></label>
            <button className="btn pri">Apply filters</button>
          </div>
          {!!options?.unavailable_sources?.length && <p className="small">Some employer boards are missing from these filters.</p>}
        </div>}
      </div>
    </form>
    {changed && <p className="jobs-copy" role="status">Choose Find jobs to update these results.</p>}
    {sites.length > 0 && <div className="jobs-sites" role="group" aria-label="Search other job sites">
      <span>Search elsewhere</span>{sites.map(site => <a key={site.name} href={site.url} target="_blank" rel="noopener noreferrer">
        {site.name} <span aria-hidden="true">↗</span><span className="visually-hidden"> in a new tab</span></a>)}
    </div>}
    {loading && <CardSkeleton label="Searching employer boards" lines={4} />}
    {error && <div className="jobs-feedback" role="alert"><p>{error}</p>
      <button type="button" className="btn ghost" onClick={() => setFilters({ ...filters })}>Retry search</button></div>}
    {result && <section className="jobs-results" aria-label="Singapore openings">
      <h2 aria-live="polite">{result.total} {result.total === 1 ? 'job' : 'jobs'} in Singapore</h2>
      {!!result.unavailable_sources?.length && <p role="status">Some employer boards could not be read. Results may be incomplete.</p>}
      {result.items.length === 0 && <p className="jobs-copy">No roles match this search. Try fewer keywords or clear the filters.</p>}
      <ul aria-label="Search results" className="jobs-list">
        {result.items.map((posting: Posting) => <LiveRole posting={posting} key={posting.id} actions={actions} limited={limited} />)}
      </ul>
      {result.next_cursor && <button type="button" className="btn ghost jobs-more" disabled={more} onClick={loadMore}>
        {more ? 'Loading…' : 'Show more jobs'}
      </button>}
    </section>}
    {!filters && <p className="jobs-copy">Leave keywords blank to see all Singapore roles. Recommendations use your Career Goal and Skills Profile.</p>}
    <TestOpenings actions={actions} />
    <aside className="jobs-goal-link">Already have a job description?
      <Link href="/career-goal/job-description?new=1" onClick={upgradeInstead(limited)}>Set as Career Goal</Link>
    </aside>
  </>;
}

function CheckGroup({ legend, options, names, selected, change }: {
  legend: string; options: FilterOption[]; names: Record<string, string>; selected: string[]; change: (values: string[]) => void
}) {
  return <fieldset>
    <legend>{legend}</legend>
    {options.map(option => <label key={option.value} className="jobs-check">
      <input type="checkbox" checked={selected.includes(option.value)} onChange={event => change(event.target.checked
        ? [...selected, option.value] : selected.filter(value => value !== option.value))} />
      {names[option.value] ?? option.value} ({option.count})
    </label>)}
    {!options.length && <p className="small">No options available</p>}
  </fieldset>;
}
