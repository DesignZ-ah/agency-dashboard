// Which Claude model answers a Lume request.
//
// Every chat answer and daily briefing uses the default model (Claude Haiku).
// A person can ask for Claude Sonnet for one message — by writing something
// like "Use Sonnet for this", or with the one-message switch in the Lume
// panel. The next message goes back to Haiku unless they ask again.
//
// Lume never swaps models on its own. Before a request, the model is checked
// against the Models API (free, cached for a few minutes); if it isn't
// available to this API key, the person is told, and nothing else is tried.
import Anthropic from '@anthropic-ai/sdk';
import { ApiError } from '../http.ts';
import { log } from '../log.ts';
import { client } from './claude.ts';
import { lumeConfig } from '../env.ts';

export type ModelChoice = 'default' | 'sonnet';

export const MODELS: Record<ModelChoice, { id: string; label: string }> = {
  default: { id: lumeConfig.model, label: /haiku/i.test(lumeConfig.model) ? 'Claude Haiku' : lumeConfig.model },
  sonnet: { id: lumeConfig.sonnetModel, label: 'Claude Sonnet' },
};

/** Explicit requests for Sonnet in the message itself. Mentions such as "what is Sonnet?" don't count. */
const ASKS_FOR_SONNET = [
  /\b(?:use|using|with|switch to|try|via|ask|run (?:this|it) (?:on|with)|answer (?:this )?with)\s+(?:claude\s+)?sonnet\b/i,
  /\bsonnet\s+(?:for|on)\s+(?:this|that|it)\b/i,
  /^\s*\/sonnet\b/i,
];

export function chooseModel(message: string, choice?: ModelChoice): ModelChoice {
  if (choice === 'sonnet') return 'sonnet';
  return ASKS_FOR_SONNET.some((re) => re.test(message)) ? 'sonnet' : 'default';
}

const AVAILABLE_FOR_MS = 10 * 60_000;
const checked = new Map<string, number>();

function unavailable(choice: ModelChoice): ApiError {
  const m = MODELS[choice];
  const message =
    choice === 'sonnet'
      ? `${m.label} (${m.id}) isn’t available to Lume right now, so I didn’t answer — and I didn’t switch to another model. Send the message again without “use Sonnet” to use ${MODELS.default.label}, or try Sonnet later.`
      : `${m.label} (${m.id}) isn’t available to Lume right now, so I didn’t answer and didn’t switch to another model. An owner can check the Anthropic account, or set LUME_MODEL on the server.`;
  return new ApiError(503, 'lume_model_unavailable', message, { retryable: false });
}

/** Throws a clear error if the chosen model can't be used. Network trouble is left to the request itself. */
export async function ensureAvailable(choice: ModelChoice): Promise<void> {
  if (!client) return;
  const { id } = MODELS[choice];
  if ((checked.get(id) ?? 0) > Date.now()) return;
  try {
    await client.models.retrieve(id);
    checked.set(id, Date.now() + AVAILABLE_FOR_MS);
  } catch (err) {
    if (err instanceof Anthropic.NotFoundError || (err instanceof Anthropic.PermissionDeniedError && /model/i.test(err.message))) {
      log.warn('lume.model_unavailable', { model: id });
      throw unavailable(choice);
    }
    // Anything else (offline, rate limited) surfaces from the real request.
  }
}

/** Tests only: forget cached availability checks. */
export const forgetModelChecks = () => checked.clear();

/** Maps a "model not found" answer from the Messages API to the same clear error. */
export function modelErrorFor(err: unknown, choice: ModelChoice): ApiError | null {
  if (err instanceof Anthropic.NotFoundError) {
    checked.delete(MODELS[choice].id);
    return unavailable(choice);
  }
  return null;
}
