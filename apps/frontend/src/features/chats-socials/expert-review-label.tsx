import { Icon } from '@/components/ui/icon';

export function ExpertReviewLabel({ verified, compact = false }: { verified: boolean; compact?: boolean }) {
 if (!verified) return null;
 const label = compact ? 'Reviewed by elo' : 'Application reviewed by elo';
 return <span className="socials-proof" role="img" aria-label={label}><Icon name="check"/>{label}</span>;
}
