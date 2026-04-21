import {
  voice,
  llm,
  defineAgent,
  cli,
  ServerOptions,
  type JobContext,
  type JobProcess,
} from '@livekit/agents';

import * as openai from '@livekit/agents-plugin-openai';
import * as google from '@livekit/agents-plugin-google';
import * as silero from '@livekit/agents-plugin-silero';
import { config as loadEnv } from 'dotenv';

import { fileURLToPath } from 'node:url';

const envFiles = [
  fileURLToPath(new URL('../.env.local', import.meta.url)),
  fileURLToPath(new URL('../.env', import.meta.url)),
  fileURLToPath(new URL('.env.local', import.meta.url)),
  fileURLToPath(new URL('.env', import.meta.url)),
];

for (const path of envFiles) {
  loadEnv({ path, override: false });
}

const GROQ_STT_MODEL = process.env.GROQ_STT_MODEL || 'whisper-large-v3-turbo';
const GEMINI_LLM_MODEL = process.env.GEMINI_LLM_MODEL || 'gemini-3-flash-preview';
const GEMINI_LLM_FALLBACK_MODEL = process.env.GEMINI_LLM_FALLBACK_MODEL || 'gemini-2.5-flash';
const GEMINI_TTS_MODEL = process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts';
const GEMINI_TTS_VOICE = process.env.GEMINI_TTS_VOICE || 'Zephyr';
const AGENT_GREETING_ENABLED = process.env.AGENT_GREETING_ENABLED === 'true';
const AGENT_GREETING_TEXT =
  process.env.AGENT_GREETING_TEXT ||
  'Neural link established. Systems are online. How can I assist you?';
const AGENT_DISABLE_TTS = process.env.AGENT_DISABLE_TTS === 'true';
const LLM_ATTEMPT_TIMEOUT_SECONDS = Number(
  process.env.GEMINI_LLM_ATTEMPT_TIMEOUT_SECONDS || '15',
);

type AgentPrewarmData = {
  vad: silero.VAD;
};

type SessionResources = {
  vad: silero.VAD;
  stt: ReturnType<typeof openai.STT.withGroq>;
  llm: llm.LLM;
  llmModels: string[];
  llmProviders: google.LLM[];
  tts?: google.beta.TTS;
};

type LogLevel = 'log' | 'warn' | 'error';

const providerDiagnostics = new WeakSet<object>();
const fallbackDiagnostics = new WeakSet<object>();

function logWithLevel(level: LogLevel, message: string, details?: unknown) {
  if (details === undefined) {
    console[level](message);
    return;
  }

  console[level](message, details);
}

function createSessionLogger(roomName: string) {
  const startedAt = Date.now();

  return (level: LogLevel, message: string, details?: Record<string, unknown>) => {
    logWithLevel(level, `[Agent] ${message}`, {
      room: roomName,
      sinceStartMs: Date.now() - startedAt,
      ...details,
    });
  };
}

function getErrorDetails(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    const extended = error as Error & {
      code?: unknown;
      status?: unknown;
      cause?: unknown;
    };

    return {
      name: error.name,
      message: error.message,
      code: extended.code,
      status: extended.status,
      cause:
        extended.cause instanceof Error
          ? extended.cause.message
          : typeof extended.cause === 'string'
            ? extended.cause
            : undefined,
    };
  }

  return {
    value:
      typeof error === 'string'
        ? error
        : error === undefined
          ? 'undefined'
          : String(error),
  };
}

function previewText(text: string, maxLength: number = 120): string {
  const trimmed = text.trim().replace(/\s+/g, ' ');
  return trimmed.length <= maxLength ? trimmed : `${trimmed.slice(0, maxLength)}...`;
}

function summarizeConversationItem(item: { role?: string; content?: unknown }) {
  if (typeof item.content === 'string') {
    return {
      role: item.role ?? '(unknown)',
      text: previewText(item.content),
      textLength: item.content.length,
    };
  }

  if (Array.isArray(item.content)) {
    return {
      role: item.role ?? '(unknown)',
      parts: item.content.length,
      partTypes: item.content.map((part) =>
        part && typeof part === 'object' && 'type' in part
          ? String((part as { type?: unknown }).type ?? 'unknown')
          : typeof part,
      ),
    };
  }

  return {
    role: item.role ?? '(unknown)',
    contentType: typeof item.content,
  };
}

function describeProvider(source: unknown): string {
  if (source && typeof source === 'object') {
    const typedSource = source as {
      model?: unknown;
      label?: () => string;
      constructor?: { name?: string };
    };

    if (typeof typedSource.model === 'string' && typedSource.model) {
      return typedSource.model;
    }

    if (typeof typedSource.label === 'function') {
      return typedSource.label();
    }

    if (typedSource.constructor?.name) {
      return typedSource.constructor.name;
    }
  }

  return typeof source;
}

function uniqueModels(models: string[]): string[] {
  return [...new Set(models.map((model) => model.trim()).filter(Boolean))];
}

function createGoogleLlm(model: string): google.LLM {
  return new google.LLM({
    model,
    temperature: 0.35,
    maxOutputTokens: 512,
  });
}

function createSessionResources(vad: silero.VAD): SessionResources {
  const llmModels = uniqueModels([GEMINI_LLM_MODEL, GEMINI_LLM_FALLBACK_MODEL]);
  const llmProviders = llmModels.map(createGoogleLlm);
  const primaryLlm = llmProviders[0]!;
  const fallbackLlm =
    llmProviders.length === 1
      ? primaryLlm
      : new llm.FallbackAdapter({
        llms: llmProviders,
        attemptTimeout: LLM_ATTEMPT_TIMEOUT_SECONDS,
        maxRetryPerLLM: 0,
        retryInterval: 0.25,
        retryOnChunkSent: false,
      });

  return {
    vad,
    stt: openai.STT.withGroq({
      model: GROQ_STT_MODEL,
      detectLanguage: true,
    }),
    llm: fallbackLlm,
    llmModels,
    llmProviders,
    tts: AGENT_DISABLE_TTS
      ? undefined
      : new google.beta.TTS({
        model: GEMINI_TTS_MODEL,
        voiceName: GEMINI_TTS_VOICE,
        instructions: 'Speak naturally, clearly, and with low latency.',
      }),
  };
}

function loadPrewarmedVad(proc: JobProcess): silero.VAD {
  const cached = proc.userData as Partial<AgentPrewarmData>;
  const vad = cached.vad;

  if (!vad) {
    throw new Error('Agent VAD was not prewarmed');
  }

  return vad;
}

function attachProviderErrorLogs(
  target: object & {
    on: (event: 'error', listener: (payload: { error: unknown }) => void) => unknown;
  },
  label: string,
  log: ReturnType<typeof createSessionLogger>,
) {
  if (providerDiagnostics.has(target)) {
    return;
  }

  providerDiagnostics.add(target);
  target.on('error', ({ error }) => {
    log('error', `${label} provider error`, getErrorDetails(error));
  });
}

function attachFallbackLogs(
  target: llm.LLM,
  log: ReturnType<typeof createSessionLogger>,
) {
  const fallbackTarget = target as llm.LLM & {
    on?: (
      event: 'llm_availability_changed',
      listener: (payload: { llm: llm.LLM; available: boolean }) => void,
    ) => unknown;
  };

  if (!fallbackTarget.on || fallbackDiagnostics.has(fallbackTarget as object)) {
    return;
  }

  fallbackDiagnostics.add(fallbackTarget as object);
  fallbackTarget.on('llm_availability_changed', ({ llm: currentLlm, available }) => {
    log(available ? 'log' : 'warn', 'LLM availability changed', {
      model: currentLlm.model,
      available,
    });
  });
}

function attachSessionEventLogs(
  session: voice.AgentSession,
  log: ReturnType<typeof createSessionLogger>,
) {
  session.on(voice.AgentSessionEventTypes.UserInputTranscribed, (event) => {
    if (!event.isFinal) {
      return;
    }

    log('log', 'Final transcript received', {
      language: event.language ?? 'unknown',
      transcript: previewText(event.transcript),
    });
  });

  session.on(voice.AgentSessionEventTypes.AgentStateChanged, (event) => {
    log('log', 'Agent state changed', {
      from: event.oldState,
      to: event.newState,
    });
  });

  session.on(voice.AgentSessionEventTypes.ConversationItemAdded, (event) => {
    log('log', 'Conversation item added', summarizeConversationItem(event.item));
  });

  session.on(voice.AgentSessionEventTypes.SpeechCreated, (event) => {
    log('log', 'Speech handle created', {
      source: event.source,
      userInitiated: event.userInitiated,
    });
  });

  session.on(voice.AgentSessionEventTypes.SessionUsageUpdated, (event) => {
    log('log', 'Session usage updated', {
      modelUsage: event.usage.modelUsage,
    });
  });

  session.on(voice.AgentSessionEventTypes.Error, (event) => {
    log('error', 'Session error', {
      source: describeProvider(event.source),
      ...getErrorDetails(event.error),
    });
  });

  session.on(voice.AgentSessionEventTypes.Close, (event) => {
    log(event.error ? 'error' : 'warn', 'Session closed', {
      reason: event.reason,
      ...(event.error ? getErrorDetails(event.error) : {}),
    });
  });
}

export default defineAgent({
  prewarm: async (proc: JobProcess) => {
    const vad = await silero.VAD.load();
    proc.userData = { vad } satisfies AgentPrewarmData;
  },

  entry: async (ctx: JobContext) => {
    if (!process.env.GROQ_API_KEY) {
      throw new Error('Missing GROQ_API_KEY for Groq Whisper STT');
    }

    if (!process.env.GOOGLE_API_KEY) {
      throw new Error('Missing GOOGLE_API_KEY for Gemini LLM/TTS');
    }

    const log = createSessionLogger(ctx.room.name ?? '(unknown-room)');
    const vad = loadPrewarmedVad(ctx.proc);
    const { stt, llm, llmModels, llmProviders, tts } = createSessionResources(vad);

    log('log', 'Voice agent starting', {
      stt: GROQ_STT_MODEL,
      llmPrimary: GEMINI_LLM_MODEL,
      llmFallbacks: llmModels.slice(1),
      tts: tts ? GEMINI_TTS_MODEL : '(disabled)',
      voice: tts ? GEMINI_TTS_VOICE : '(disabled)',
      greetingEnabled: AGENT_GREETING_ENABLED,
      llmAttemptTimeoutSeconds: LLM_ATTEMPT_TIMEOUT_SECONDS,
    });

    const agent = new voice.Agent({
      instructions: `
You are a natural, human-like voice assistant.
Respond conversationally, short and clear.
`,
    });

    const session = new voice.AgentSession({
      vad,
      stt,
      llm,
      ...(tts ? { tts } : {}),
      preemptiveGeneration: true,

      turnHandling: {
        turnDetection: 'vad',
        interruption: {
          mode: 'adaptive',
        },
        endpointing: {
          minDelay: 150,
          maxDelay: 650,
        },
      },
    });

    attachProviderErrorLogs(stt, 'STT', log);
    attachProviderErrorLogs(llm, 'LLM', log);
    attachFallbackLogs(llm, log);

    for (const provider of llmProviders) {
      attachProviderErrorLogs(provider, `LLM ${provider.model}`, log);
    }

    if (tts) {
      attachProviderErrorLogs(tts, 'TTS', log);
    }

    attachSessionEventLogs(session, log);

    log('log', 'Connecting to room');
    await session.start({
      agent,
      room: ctx.room,
      inputOptions: {
        textEnabled: true,
        audioEnabled: true,
        textInputCallback: (sess, ev) => {
          const text = ev.text.trim();
          if (!text) {
            return;
          }

          log('log', 'Text input received', {
            text: previewText(text),
            textLength: text.length,
          });
          sess.interrupt();
          const handle = sess.generateReply({ userInput: text });
          log('log', 'Reply generation requested from text input', {
            speechHandleCreated: Boolean(handle),
          });
        },
      },
    });

    log('log', 'Session started successfully');

    if (AGENT_GREETING_ENABLED && tts) {
      void session
        .say(AGENT_GREETING_TEXT)
        .waitForPlayout()
        .catch((error) => {
          log('error', 'Greeting failed', getErrorDetails(error));
        });
    }
  },
});

cli.runApp(
  new ServerOptions({
    agent: fileURLToPath(import.meta.url),
    agentName: 'voice-agent',
  }),
);
