import { cvRequest } from './cv';

export type NetworkExperience = { role: string; company: string; dates: string; description: string };
type Suggestions = { experiences: NetworkExperience[] };

function valid(value: unknown): value is Suggestions {
 if (!value || typeof value !== 'object' || !('experiences' in value) || !Array.isArray(value.experiences)) return false;
 const bounded = (field: unknown, limit: number) => typeof field === 'string' && Array.from(field).length <= limit;
 return value.experiences.length <= 160 && value.experiences.every(item =>
  item && typeof item === 'object' && Object.keys(item).length === 4 && bounded(item.role, 120) && item.role.trim() &&
  bounded(item.company, 120) && bounded(item.dates, 80) && bounded(item.description, 1000));
}

export function loadNetworkExperience(token: string): Promise<Suggestions> {
 return cvRequest('/cv/network-experience', token, undefined, valid);
}
