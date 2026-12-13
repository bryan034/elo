import type { PipDestination } from '@/lib/api/career';
import { loadExpertStatus, loadSocials, type ApplicationStatus, type SocialsWorkspace } from '@/lib/api/socials';
import { hasExpertListing } from './expert-entry';
import { matchReason } from './match-reason';
import { messagePath, networkPath } from './network-context';

type Answer = { text: string; destination: PipDestination; secondary?: PipDestination };

const application: PipDestination = { kind: 'page', target: 'expert_application', label: 'Expert application', href: '/chats-socials/apply' };
const inbox: PipDestination = { kind: 'page', target: 'expert_inbox', label: 'Expert inbox', href: networkPath('expert') };
const upgrade: PipDestination = { kind: 'page', target: 'network_premium', label: 'Upgrade to Premium', href: '/profile/billing' };

export function networkQuestions(path: string, premium: boolean, status?: ApplicationStatus) {
 if (path === application.href) return ['How do I verify my work email?', 'Check my expert application'];
 const host = status && hasExpertListing(status);
 if (host && (!premium || new URLSearchParams(window.location.search).get('tab') === 'expert')) {
  return ['How do I manage requests?', 'How do I change my availability?', 'Where are my messages?'];
 }
 const apply = host ? 'Open my expert inbox' : status && status !== 'none' ? 'Check my expert application' : 'How do I become an expert?';
 if (!premium) return ['Why is networking locked?', apply];
 return ['Who should I talk to?', 'Where are my messages?', apply, 'How do I book a coffee chat?'];
}

function applicationAnswer(status: ApplicationStatus, target: PipDestination['target']): Answer | undefined {
 if (hasExpertListing(status)) return {
  text: status === 'inactive' ? 'Your listing is paused. You can still manage existing requests in Expert inbox.'
   : 'You’re already an expert. Open Expert inbox to reply to requests, edit your profile or set your weekly time in Availability.',
  destination: inbox,
 };
 if (status === 'submitted') return { text: 'Your application is with the elo team. Check your status here or in My profile.', destination: application };
 if (status === 'declined') return { text: 'Read the team’s feedback, update your details and submit again when you’re ready.', destination: application };
 if (status === 'draft') return { text: 'Your draft is saved. Verify your work email with the six-digit code, review your listing and submit it to the elo team.', destination: application };
 if (target === 'expert_inbox') return { text: 'Your expert inbox appears after the elo team approves your application. You can apply on any plan.', destination: application };
}

function recommendation(data: SocialsWorkspace, destination: PipDestination): Answer {
 if (!data.goal_available) return { text: 'I couldn’t check your goal right now. You can still browse Discover or retry recommendations there.', destination };
 if (!data.goal_role) return {
  text: 'Set a career goal so Discover can suggest experts in your target role or field.',
  destination: { kind: 'page', target: 'career_goal', href: '/career-goal', label: 'Career Goal' },
 };
 const match = data.recommendations.find(item => !data.connections.some(row => row.expert_id === item.expert_id && row.status === 'declined'));
 const expert = match && data.experts.find(item => item.id === match.expert_id);
 if (!expert || !match) return { text: 'I couldn’t find a match for that goal yet. Search Discover by role, field or skill to explore other experts.', destination };
 const first = expert.name.split(' ')[0];
 return {
  text: `For your ${data.goal_role} goal, I’d start with ${expert.name}, ${expert.role} at ${expert.organisation}. ${matchReason(expert, match)}`,
  destination: { ...destination, href: networkPath('discover', expert.id), label: `View ${first}’s profile` },
  secondary: { kind: 'page', target: 'expert_messages', href: messagePath('to', expert.id), label: `Message ${first}` },
 };
}

export async function networkAnswer(destination: PipDestination, token: string, premium: boolean, signal: AbortSignal): Promise<Answer | undefined> {
 const { target } = destination;
 if (target === 'expert_application' || target === 'expert_inbox') {
  const { status } = await loadExpertStatus(token, signal);
  return applicationAnswer(status, target);
 }
 if (target === 'network_premium' && premium) return {
  text: 'Your Premium plan includes networking. Open Discover to see experts matched to your career goal.',
  destination: { kind: 'page', target: 'expert_matches', label: 'Discover experts', href: networkPath('discover') },
 };
 if (target !== 'expert_matches' && target !== 'expert_coffee' && target !== 'expert_messages'
  && target !== 'expert_saved' && target !== 'expert_connections') return;
 const data = await loadSocials(token, signal);
 if (data.access === 'locked') {
  if (target === 'expert_messages' && data.expert_inbox) return { text: 'Open Messages to reply to your connections. You can accept a new introduction from a member there, too.', destination };
  if (target === 'expert_coffee' && data.bookings.length) return { text: 'You can open existing coffee chats and private notes. New bookings require Premium and chat credits.', destination };
  return premium ? { text: 'Your networking access is paused. Contact the elo team for help.', destination }
   : { text: 'Reaching out to experts requires Premium. You can still apply to become an expert on the Free plan.', destination: upgrade };
 }
 if (target === 'expert_matches') return recommendation(data, destination);
 if (target === 'expert_coffee') return {
  text: `Choose a time in Coffee chats, then send your question. A 30-minute chat costs one credit. You have ${data.credits} chat ${data.credits === 1 ? 'credit' : 'credits'} left.`,
  destination,
 };
}
