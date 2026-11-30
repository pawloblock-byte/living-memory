export type ProviderId = 'openai' | 'anthropic' | 'google' | 'local' | 'mock';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface ChatResult {
  text: string;
  provider: ProviderId;
  model: string;
  usage?: { input?: number; output?: number };
}

export interface LLMAdapter {
  id: ProviderId;
  label: string;
  chat(messages: ChatMessage[], opts?: ChatOptions): Promise<ChatResult>;
}

export interface AdapterConfig {
  apiKey?: string;
  /** For OpenAI-compatible local servers (Ollama, LM Studio, vLLM, ...). */
  baseUrl?: string;
  model?: string;
}

export const PROVIDERS: { id: ProviderId; label: string; defaultModel: string; needsKey: boolean; hint: string }[] = [
  { id: 'openai', label: 'OpenAI', defaultModel: 'gpt-4o-mini', needsKey: true, hint: 'https://platform.openai.com/api-keys' },
  { id: 'anthropic', label: 'Anthropic', defaultModel: 'claude-sonnet-4-5', needsKey: true, hint: 'https://console.anthropic.com/settings/keys' },
  { id: 'google', label: 'Google Gemini', defaultModel: 'gemini-2.0-flash', needsKey: true, hint: 'https://aistudio.google.com/app/apikey' },
  { id: 'local', label: 'Local / OpenAI-compatible', defaultModel: 'llama3.1', needsKey: false, hint: 'Enter your local base URL, e.g. http://localhost:11434/v1' },
  { id: 'mock', label: 'Simulated agent (no key)', defaultModel: 'living-memory-local', needsKey: false, hint: 'Runs entirely in your browser so you can explore the memory without any API key' },
];

function trim(s: string, n = 4000): string {
  return s.length > n ? s.slice(0, n) : s;
}

async function safeJson(res: Response): Promise<any> {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

function sanitizeError(provider: string, status: number, body: any): Error {
  const msg =
    body?.error?.message ||
    body?.error?.type ||
    body?.message ||
    (typeof body?.raw === 'string' ? body.raw.slice(0, 240) : '') ||
    `HTTP ${status}`;
  return new Error(`${provider} request failed (${status}): ${msg}`);
}

class OpenAICompatibleAdapter implements LLMAdapter {
  id: ProviderId;
  label: string;
  private apiKey: string;
  private baseUrl: string;
  private defaultModel: string;

  constructor(id: ProviderId, label: string, cfg: AdapterConfig, baseUrl: string, defaultModel: string) {
    this.id = id;
    this.label = label;
    this.apiKey = cfg.apiKey ?? '';
    this.baseUrl = (cfg.baseUrl || baseUrl).replace(/\/$/, '');
    this.defaultModel = cfg.model || defaultModel;
  }

  async chat(messages: ChatMessage[], opts: ChatOptions = {}): Promise<ChatResult> {
    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: opts.model || this.defaultModel,
        messages: messages.map((m) => ({ role: m.role, content: trim(m.content, 24000) })),
        temperature: opts.temperature ?? 0.4,
        max_tokens: opts.maxTokens ?? 1200,
      }),
      signal: opts.signal,
    });
    const json = await safeJson(res);
    if (!res.ok) throw sanitizeError(this.label, res.status, json);
    const text = json?.choices?.[0]?.message?.content;
    if (typeof text !== 'string') throw new Error(`${this.label}: empty response`);
    return {
      text,
      provider: this.id,
      model: json?.model ?? opts.model ?? this.defaultModel,
      usage: { input: json?.usage?.prompt_tokens, output: json?.usage?.completion_tokens },
    };
  }
}

class AnthropicAdapter implements LLMAdapter {
  id: ProviderId = 'anthropic';
  label = 'Anthropic';
  private apiKey: string;
  private defaultModel: string;

  constructor(cfg: AdapterConfig) {
    this.apiKey = cfg.apiKey ?? '';
    this.defaultModel = cfg.model || 'claude-sonnet-4-5';
  }

  async chat(messages: ChatMessage[], opts: ChatOptions = {}): Promise<ChatResult> {
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    const rest = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role, content: trim(m.content, 24000) }));
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: opts.model || this.defaultModel,
        max_tokens: opts.maxTokens ?? 1200,
        temperature: opts.temperature ?? 0.4,
        ...(system ? { system: trim(system, 12000) } : {}),
        messages: rest,
      }),
      signal: opts.signal,
    });
    const json = await safeJson(res);
    if (!res.ok) throw sanitizeError(this.label, res.status, json);
    const text = Array.isArray(json?.content) ? json.content.map((c: any) => c.text ?? '').join('') : '';
    if (!text) throw new Error('Anthropic: empty response');
    return { text, provider: this.id, model: json?.model ?? this.defaultModel, usage: { input: json?.usage?.input_tokens, output: json?.usage?.output_tokens } };
  }
}

class GoogleAdapter implements LLMAdapter {
  id: ProviderId = 'google';
  label = 'Google Gemini';
  private apiKey: string;
  private defaultModel: string;

  constructor(cfg: AdapterConfig) {
    this.apiKey = cfg.apiKey ?? '';
    this.defaultModel = cfg.model || 'gemini-2.0-flash';
  }

  async chat(messages: ChatMessage[], opts: ChatOptions = {}): Promise<ChatResult> {
    const model = opts.model || this.defaultModel;
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: trim(m.content, 24000) }] }));
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...(system ? { system_instruction: { parts: [{ text: trim(system, 12000) }] } } : {}),
          contents,
          generationConfig: { temperature: opts.temperature ?? 0.4, maxOutputTokens: opts.maxTokens ?? 1200 },
        }),
        signal: opts.signal,
      },
    );
    const json = await safeJson(res);
    if (!res.ok) throw sanitizeError(this.label, res.status, json);
    const parts = json?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts) ? parts.map((p: any) => p.text ?? '').join('') : '';
    if (!text) throw new Error('Gemini: empty response');
    return { text, provider: this.id, model, usage: { input: json?.usageMetadata?.promptTokenCount, output: json?.usageMetadata?.candidatesTokenCount } };
  }
}

/**
 * A deterministic on-device agent used for the public demo and offline mode.
 * It reads the Living Memory context that the caller injects and answers in a
 * way that makes the memory visible, without any network key.
 */
class SimulatedAdapter implements LLMAdapter {
  id: ProviderId = 'mock';
  label = 'Simulated agent';
  async chat(messages: ChatMessage[], opts: ChatOptions = {}): Promise<ChatResult> {
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
    const user = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const facts = (system.match(/^- \(world[^\n]*$/gm) || []).map((l) => l.replace(/^- \([^)]*\)\s*/, ''));
    const beliefs = (system.match(/^- \(conf[^\n]*$/gm) || []).map((l) => l.replace(/^- \([^)]*\)\s*/, ''));
    const next = system.match(/next step:\s*(.+)/i)?.[1];
    const retrieved = (system.match(/^- \[[^\]]+\]\s*(.+)$/gm) || []).map((l) => l.replace(/^- \[[^\]]+\]\s*/, ''));
    const lines: string[] = [];
    if (retrieved.length || facts.length) {
      lines.push(`I have context from earlier sessions. I recall:`);
      for (const f of [...facts, ...retrieved].slice(0, 4)) lines.push(`• ${f}`);
    } else {
      lines.push(`This is our first exchange, so my memory is still forming.`);
    }
    if (beliefs.length) lines.push(`I also hold these beliefs (not facts): ${beliefs.slice(0, 2).join('; ')}`);
    if (next) lines.push(`\nContinuing the project, the next step is: ${next}.`);
    const memoryIntent = /(remember|note that|keep in mind|تذكر|احفظ|لاحظ)/i.test(user);
    if (memoryIntent) lines.push(`\nI will retain that as a durable memory so it survives model and session changes.`);
    lines.push(`\nYou asked: “${user.slice(0, 180)}”`);
    lines.push(
      `\nI am the simulated agent. I run fully in your browser with no API key, and I write to the same Living Memory store a real model would use. Connect OpenAI, Anthropic, Gemini or a local model to replace me — the memory stays.`,
    );
    return { text: lines.join('\n'), provider: 'mock', model: opts.model || 'simulated-living-agent' };
  }
}

export function createAdapter(provider: ProviderId, cfg: AdapterConfig = {}): LLMAdapter {
  switch (provider) {
    case 'openai':
      return new OpenAICompatibleAdapter('openai', 'OpenAI', cfg, 'https://api.openai.com/v1', 'gpt-4o-mini');
    case 'local':
      return new OpenAICompatibleAdapter('local', 'Local model', cfg, cfg.baseUrl || 'http://localhost:11434/v1', 'llama3.1');
    case 'anthropic':
      return new AnthropicAdapter(cfg);
    case 'google':
      return new GoogleAdapter(cfg);
    case 'mock':
    default:
      return new SimulatedAdapter();
  }
}

export async function summarizeEpisodes(
  adapter: LLMAdapter,
  episodes: { content: string }[],
): Promise<{ content: string; importance: number; confidence: number }> {
  if (adapter.id === 'mock' || episodes.length < 2) {
    const joined = episodes.map((e) => `- ${e.content}`).join('\n');
    return {
      content: `Consolidated ${episodes.length} episodes: ${episodes.map((e) => e.content.slice(0, 120)).join(' | ')}`.slice(0, 900),
      importance: 0.6,
      confidence: 0.7,
    };
  }
  const result = await adapter.chat(
    [
      {
        role: 'system',
        content:
          'You are the reflection process of a living memory. Summarise the following episodes into dense, durable semantic knowledge. Keep concrete decisions, facts, preferences and next steps. Do not invent. Respond in the same language as the episodes. Max 6 sentences.',
      },
      { role: 'user', content: episodes.map((e) => `- ${e.content}`).join('\n').slice(0, 8000) },
    ],
    { temperature: 0.2, maxTokens: 400 },
  );
  return { content: result.text.trim(), importance: 0.65, confidence: 0.75 };
}
