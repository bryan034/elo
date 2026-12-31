import { useId, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { emptyFilters, type EventFilters, type EventItem } from './agenda';

type Props = { items: EventItem[]; filters: EventFilters; change: (filters: EventFilters) => void };

export function DiscoveryFilters({ items, filters, change }: Props) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const update = (key: keyof EventFilters, value: string) => change({ ...filters, [key]: value });
  const count = Object.entries(filters).filter(([key, value]) => key !== 'query' && value).length;
  const invalid = !!filters.from && !!filters.to && filters.to < filters.from;
  const categories = [...new Set(items.map(item => item.category))].sort();
  const industries = [...new Set(items.flatMap(item => item.industries))].sort();
  return <section className="event-search" aria-label="Find events">
    <div className="event-search-row">
      <label className="event-query">
        <Icon name="search"/>
        <input type="search" aria-label="Search events" placeholder="Search events" title="Search by title, topic or organiser"
          value={filters.query} onChange={event => update('query', event.target.value)}/>
      </label>
      <button type="button" className="btn ghost" aria-controls={id} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="filter"/>Filters{count ? ' (' + count + ')' : ''}
      </button>
    </div>
    <div id={id} hidden={!open}>
      <div className="event-filters">
        <label>From<input type="date" value={filters.from} max={filters.to} aria-invalid={invalid}
          onChange={event => update('from', event.target.value)}/></label>
        <label>To<input type="date" value={filters.to} min={filters.from} aria-invalid={invalid}
          onChange={event => update('to', event.target.value)}/></label>
        <label>Industry<select value={filters.industry} onChange={event => update('industry', event.target.value)}>
          <option value="">All industries</option>
          {industries.map(value => <option key={value}>{value}</option>)}
        </select></label>
        <label>Category<select value={filters.category} onChange={event => update('category', event.target.value)}>
          <option value="">All categories</option>
          {categories.map(value => <option key={value}>{value}</option>)}
        </select></label>
        <label>Format<select value={filters.format} onChange={event => update('format', event.target.value)}>
          <option value="">All formats</option><option value="online">Online</option><option value="in_person">In person</option>
        </select></label>
        <label>Price<select value={filters.price} onChange={event => update('price', event.target.value)}>
          <option value="">All prices</option><option value="free">Free</option><option value="paid">Paid</option>
          <option value="unknown">Price not listed</option>
        </select></label>
      </div>
    </div>
    {invalid && <p className="event-form-error" role="alert">Choose an end date on or after the start date.</p>}
    {!!(count || filters.query) && <button className="event-text-action" type="button" onClick={() => change(emptyFilters)}>
      Clear search and filters
    </button>}
  </section>;
}
