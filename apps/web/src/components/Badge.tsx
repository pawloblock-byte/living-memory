import type { MemoryNetwork, MemoryType } from '@living-memory/shared-types';

const TYPE_CLASS: Record<MemoryType, string> = {
  episodic: 'badge-episodic',
  semantic: 'badge-semantic',
  procedural: 'badge-procedural',
  feedback: 'badge-feedback',
};

const NET_CLASS: Record<MemoryNetwork, string> = {
  world: 'badge-world',
  experience: 'badge-experience',
  observation: 'badge-observation',
  opinion: 'badge-opinion',
};

export function TypeBadge({ type }: { type: MemoryType }) {
  return <span className={`badge ${TYPE_CLASS[type]}`}>{type}</span>;
}

export function NetworkBadge({ network }: { network: MemoryNetwork }) {
  return <span className={`badge ${NET_CLASS[network]}`}>{network}</span>;
}

export function Badge({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: string }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}
