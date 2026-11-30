import type { LivingMemoryEngine } from '@living-memory/memory-engine';

/**
 * Seeds a small, honest sample so a brand-new demo agent can immediately show
 * recall, supersession, reflection and project continuity. Everything is real
 * engine data, not mocked UI state.
 */
export async function seedDemo(engine: LivingMemoryEngine, agentId: string, agentName: string): Promise<void> {
  const stats = engine.stats(agentId);
  if (stats.total > 0) return;

  await engine.retain({
    agentId,
    type: 'semantic',
    network: 'world',
    content: `${agentName} is an autonomous agent whose memory lives locally and survives model changes.`,
    importance: 0.8,
    pinned: true,
    tags: ['identity'],
  });
  await engine.retain({
    agentId,
    type: 'semantic',
    network: 'world',
    content:
      'Living Memory stores four memory types (episodic, semantic, procedural, feedback) across four networks (world, experience, observation, opinion).',
    importance: 0.85,
    pinned: true,
    tags: ['architecture'],
  });
  await engine.retain({
    agentId,
    type: 'procedural',
    network: 'world',
    content: 'To deploy the demo: npm run build, then publish dist to GitHub Pages. The demo is fully client-side.',
    importance: 0.7,
    tags: ['deploy', 'procedure'],
  });

  await engine.retain({
    agentId,
    type: 'semantic',
    network: 'opinion',
    content: 'The user prefers PostgreSQL with pgvector for storage and embeddings.',
    importance: 0.6,
    confidence: 0.7,
    subject: 'database',
    tags: ['preference', 'database'],
  });
  const newer = await engine.retain({
    agentId,
    type: 'semantic',
    network: 'opinion',
    content: 'The user moved to MongoDB for storage instead.',
    importance: 0.6,
    confidence: 0.65,
    subject: 'database',
    tags: ['preference', 'database'],
  });
  void newer;

  await engine.retain({
    agentId,
    type: 'feedback',
    network: 'opinion',
    content: 'Explanations should be short, concrete and honest about limits.',
    importance: 0.75,
    confidence: 0.9,
    pinned: true,
    tags: ['preference', 'style'],
  });

  const episodes = [
    'We designed the entity as a pulsing orb that waits for an agent connection.',
    'We implemented recall with hybrid scoring: similarity, keyword, importance, recency and reinforcement.',
    'We added exponential decay, semantic deduplication and a recoverable trash.',
    'We connected the local encrypted file vault using AES-256-GCM in the browser.',
    'We published the first open-source demo on GitHub Pages.',
  ];
  for (const content of episodes) {
    await engine.retain({
      agentId,
      type: 'episodic',
      network: 'experience',
      content,
      importance: 0.55,
      tags: ['build-log'],
    });
  }
  await engine.reflect(agentId, { force: true });

  await engine.upsertProject(agentId, {
    name: 'Living Memory launch',
    status: 'active',
    currentState: {
      lastTask: 'Shipped the memory engine and the entity dashboard.',
      nextStep: 'Connect a wallet and test the trial and subscription flow end to end.',
      files: ['apps/web/src/store.tsx', 'packages/memory-engine/src/engine.ts'],
      notes: 'Memory is the product. The model is replaceable.',
    },
  });

  const session = await engine.startSession(agentId, 'simulated');
  await engine.bumpSession(agentId, session.id);
  await engine.endSession(
    agentId,
    session.id,
    'Built the living memory MVP: four memory types, self-maintenance, local vault and project continuity. Next: test wallet subscription.',
  );
}
