import type { Conversation } from '@/lib/api/direct-messages';
import type { Connection, Expert, SocialsWorkspace } from '@/lib/api/socials';
import { messagePath } from './network-context';

type Contact = {
 label: 'Message' | 'View conversation' | 'View request' | 'Write introduction';
 href: string;
};

function expertContact(expert: Expert, connection: Connection | undefined, threads?: Conversation[]): Contact | undefined {
 if (connection?.status === 'declined') return;
 if (connection?.status === 'connected') return { label: 'Message', href: messagePath('thread', connection.id) };
 const href = messagePath('to', expert.id);
 if (connection?.status === 'pending') {
  if (!threads) return { label: 'View request', href };
  if (threads.some(item => !item.as_expert && item.id === connection.id && item.version === connection.version && item.latest)) {
   return { label: 'View conversation', href: messagePath('thread', connection.id) };
  }
 }
 if (expert.accepting) return { label: 'Write introduction', href };
}

export function expertActions(expert: Expert, data: Pick<SocialsWorkspace, 'access' | 'connections'>, threads?: Conversation[]) {
 const enabled = data.access === 'enabled';
 const outgoing = data.connections.find(item => item.expert_id === expert.id);
 const newer = threads?.find(item => !item.as_expert && item.expert_id === expert.id &&
  (!outgoing || (item.id === outgoing.id && item.version > outgoing.version)));
 const connection = newer ?? outgoing;
 const status = connection?.status;
 const availability = !enabled ? 'Directory access is locked' : !expert.accepting ? 'Not taking new requests'
  : !expert.open_slots ? 'No upcoming times' : `${expert.open_slots} ${expert.open_slots === 1 ? 'time' : 'times'} available`;
 return {
  availability,
  connection,
  bookable: enabled && expert.accepting && !!expert.open_slots,
  contact: enabled ? expertContact(expert, connection, threads) : undefined,
  relationship: status === 'pending' ? 'Request sent' : status === 'declined' ? 'Request declined' : status === 'connected' ? 'Connected' : '',
  withdraw: enabled && status === 'pending',
  connect: enabled && expert.accepting && (!status || status === 'withdrawn'),
 };
}
