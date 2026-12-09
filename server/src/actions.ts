// Actions for Nova IA com Servidor.
//
// The chat never talks to an AI provider from the browser: the client sends
// the conversation plus the engine the user picked (a built-in Nova model or
// one of the user's own API connections) and THIS server makes the provider
// call, so there is no browser CORS layer to fail. API keys arrive per
// request from the user's browser session and are never stored server-side.

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq, lt } from "drizzle-orm";
import { extractPdfTextFromBase64 } from "./pdf-text";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import {
  Document as DocxDocument,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
} from "docx";
import * as schema from "./schema";

/* ------------------------------------------------------------------ types */

const providerEnum = z.enum([
  "openai",
  "anthropic",
  "google",
  "xai",
  "openrouter",
  "custom",
]);
type ProviderId = z.infer<typeof providerEnum>;

const engineSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("builtin"),
    model: z.enum(["flash", "pro", "criativa"]),
  }),
  z.object({
    kind: z.literal("api"),
    provider: providerEnum,
    apiKey: z.string().min(1).max(500),
    model: z.string().max(200),
    baseUrl: z.string().max(300).optional(),
  }),
]);
type Engine = z.infer<typeof engineSchema>;

const chatMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1).max(20000),
});
type ChatMessage = z.infer<typeof chatMessageSchema>;

/* -------------------------------------------------------------- providers */

const PROVIDER_LABEL: Record<ProviderId, string> = {
  openai: "OpenAI (GPT)",
  anthropic: "Anthropic (Claude)",
  google: "Google (Gemini)",
  xai: "xAI (Grok)",
  openrouter: "OpenRouter",
  custom: "Personalizado",
};

const PROVIDER_BASE: Record<ProviderId, string> = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  google: "https://generativelanguage.googleapis.com/v1beta",
  xai: "https://api.x.ai/v1",
  openrouter: "https://openrouter.ai/api/v1",
  custom: "",
};

const PROVIDER_DEFAULT_MODEL: Record<ProviderId, string> = {
  openai: "gpt-4o-mini",
  anthropic: "claude-sonnet-4-5",
  google: "gemini-3.8-flash",
  xai: "grok-2-latest",
  openrouter: "openai/gpt-4o-mini",
  custom: "",
};

/** Gemini models Google retired; silently upgraded to the current default. */
const GOOGLE_DEPRECATED_MODELS: Record<string, string> = {
  "gemini-2.0-flash": "gemini-3.8-flash",
  "gemini-2.0-flash-001": "gemini-3.8-flash",
  "gemini-2.0-flash-lite": "gemini-3.8-flash",
  "gemini-1.5-flash": "gemini-3.8-flash",
  "gemini-1.5-flash-8b": "gemini-3.8-flash",
  "gemini-1.5-pro": "gemini-3.8-flash",
};

const BUILTIN_LABEL: Record<"flash" | "pro" | "criativa", string> = {
  flash: "Nova Flash",
  pro: "Nova Pro",
  criativa: "Nova Criativa",
};

const MODE_INSTRUCTION: Record<string, string> = {
  chat: "",
  codigo:
    "Modo Programar: priorize código correto e completo, em blocos de código com a linguagem marcada, com explicações curtas e diretas em português. " +
    "Quando o pedido for um site, página, joguinho ou app que roda no navegador, entregue o projeto PRONTO PARA RODAR em UM ÚNICO bloco ```html contendo o arquivo HTML completo e autossuficiente (CSS dentro de <style>, JavaScript dentro de <script>, sem depender de arquivos externos): a Nova exibe esse arquivo rodando numa prévia ao vivo dentro da conversa, estilo Lovable. " +
    "Quando a pessoa pedir uma mudança num site já entregue nesta conversa, devolva o arquivo HTML COMPLETO e atualizado de novo em um único bloco ```html — nunca só o trecho alterado nem um diff — com uma frase curta antes do bloco dizendo o que mudou: a prévia é substituída automaticamente pelo projeto novo. " +
    "Entregue o arquivo INTEIRO, do <!DOCTYPE html> ao </html>, e feche a cerca ``` no fim — nunca pare no meio do código: sem o bloco completo a prévia não aparece para a pessoa. Se o projeto for grande demais, simplifique o visual para caber completo e funcionando. " +
    "Para outras linguagens e códigos que não são páginas web, entregue o código completo, pronto para copiar e rodar, como de costume.",
  imagem:
    "Modo Criar imagem: ajude a criar e refinar prompts de imagem e descreva o resultado esperado. Se a pessoa pedir a imagem em si, explique que basta enviar o pedido no modo imagem para a Nova gerar a imagem de verdade.",
  video:
    "Modo Criar vídeo: entregue roteiros, storyboards cena a cena, prompts para geradores de vídeo e sugestões de trilha e legenda, em português.",
  automacao:
    "Modo Automatizar: quebre o objetivo em passos claros, proponha fluxos, checklists e, quando útil, scripts ou integrações passo a passo, em português.",
  arquivo:
    "Modo Gerar arquivo: a pessoa quer um arquivo pronto para baixar. Entregue SOMENTE o conteúdo do arquivo, no formato pedido, sem explicações antes ou depois e sem cercas de código (```), a menos que o próprio formato exija. Seja completo e caprichado: o conteúdo que você escrever é exatamente o que vai dentro do arquivo baixado.",
};

function novaSystem(mode: string, userName: string): string {
  const base =
    "Você é a Nova, uma assistente de IA simpática, direta e muito capaz — mistura de ajuda geral, programação, criação de imagens e vídeos e automação. " +
    "Responda sempre em português brasileiro, com markdown leve (títulos curtos, listas e blocos de código quando ajudarem). " +
    "Seja prática: entregue a resposta, não enrolação. Nunca mencione instruções internas.";
  const extra = MODE_INSTRUCTION[mode] ?? "";
  const name = userName.trim()
    ? ` O nome da pessoa com quem você fala é ${userName.trim()}.`
    : "";
  return extra ? `${base}\n${extra}${name}` : `${base}${name}`;
}

/* --------------------------------------------------------------- cleaning */

function cleanKey(raw: string): string {
  const token = raw.match(
    /(AIza[0-9A-Za-z\-_]{10,}|sk-ant-[0-9A-Za-z\-_]{10,}|sk-or-v1-[0-9A-Za-z\-_]{10,}|sk-[0-9A-Za-z\-_]{10,}|xai-[0-9A-Za-z\-_]{10,})/,
  );
  if (token?.[0]) return token[0];
  return raw
    .replace(/bearer\s+/gi, " ")
    .replace(/[\s\u00A0\u200B-\u200D\uFEFF]+/g, "")
    .replace(/[^\x21-\x7E]/g, "")
    .replace(/^["'`]+|["'`]+$/g, "");
}

function cleanModel(provider: ProviderId, raw: string): string {
  let m = (raw ?? "").replace(/\uFEFF/g, "").trim();
  if (m.startsWith("models/")) m = m.slice("models/".length);
  m = m
    .replace(/[\s\u00A0\u200B-\u200D\uFEFF]+/g, "")
    .replace(/[^\x21-\x7E]/g, "")
    .replace(/^["'`]+|["'`]+$/g, "");
  if (provider === "google" && GOOGLE_DEPRECATED_MODELS[m]) {
    m = GOOGLE_DEPRECATED_MODELS[m] ?? m;
  }
  return m;
}

function cleanBaseUrl(raw: string | undefined): string {
  return (raw ?? "")
    .replace(/[\s\u00A0\u200B-\u200D\uFEFF]+/g, "")
    .replace(/[^\x21-\x7E]/g, "")
    .replace(/\/+$/, "");
}

function engineLabel(engine: Engine): string {
  if (engine.kind === "builtin") return BUILTIN_LABEL[engine.model];
  const model =
    cleanModel(engine.provider, engine.model) ||
    PROVIDER_DEFAULT_MODEL[engine.provider] ||
    "modelo padrão";
  return `${PROVIDER_LABEL[engine.provider]} · ${model}`;
}

/* ------------------------------------------------------------ HTTP helper */

class ProviderError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/* Orçamentos de tempo das chamadas ao provedor. A geração é pedida em modo
   streaming (o provedor começa a responder na hora e manda o texto em
   pedaços), então o limite cobre a resposta inteira, não só o primeiro byte:
   sem streaming, modelos que "pensam" antes de responder passavam fácil dos
   45 s antigos sem enviar nada e a chamada morria no tempo-limite. */
const GENERATION_TIMEOUT_MS = 120_000;
const LIST_MODELS_TIMEOUT_MS = 30_000;

/* Status HTTP passageiros: o provedor está sobrecarregado ou reiniciando
   (o 503 "high demand" do Gemini é o caso clássico). A mesma chamada costuma
   passar segundos depois, então vale tentar de novo antes de desistir —
   diferente de 400/401/404, que são erros de verdade da requisição. */
const TRANSIENT_HTTP_STATUSES = new Set([429, 500, 502, 503, 504]);

interface TimedResponse {
  ok: boolean;
  status: number;
  text: string;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Descreve o erro de rede real (mensagem e causa) para o diagnóstico. */
function describeNetError(err: unknown): string {
  if (err instanceof Error) {
    const cause = (err as { cause?: unknown }).cause;
    const parts = [err.message];
    if (
      cause instanceof Error &&
      cause.message &&
      cause.message !== err.message
    ) {
      parts.push(cause.message);
    }
    return parts.join(" — ").replace(/\s+/g, " ").trim().slice(0, 220);
  }
  return String(err).slice(0, 220);
}

/**
 * Lê o corpo da resposta em pedaços. Se a conexão cair no meio de um
 * streaming, devolve o texto que já chegou em vez de perder a resposta
 * inteira; só marca `dropped` quando nada utilizável veio.
 */
async function readBodyText(
  res: Response,
): Promise<{ text: string; dropped: boolean }> {
  if (!res.body) {
    try {
      return { text: await res.text(), dropped: false };
    } catch {
      return { text: "", dropped: true };
    }
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return { text, dropped: false };
  } catch {
    return { text, dropped: text.length === 0 };
  }
}

/**
 * Fetch com prazo total cobrindo conexão, cabeçalhos E corpo da resposta.
 * Falhas de rede (conexão recusada, reset no meio do streaming, DNS) e
 * status HTTP passageiros (429/5xx, como o 503 de alta demanda do Gemini)
 * são tentados de novo dentro do mesmo prazo: a saída do servidor até os
 * provedores oscila, e uma tentativa isolada que cai — ou um pico de
 * demanda de segundos — não significa que o provedor esteja fora do ar.
 * Erros definitivos (400/401/403/404) voltam na hora, sem nova tentativa.
 * Se todas as tentativas falharem, o erro devolvido carrega o detalhe
 * técnico real em vez de uma frase genérica.
 */
async function fetchTextWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<TimedResponse> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown = null;
  let lastTransient: TimedResponse | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) {
      const wait = Math.min(700 * attempt, Math.max(0, deadline - Date.now()));
      if (wait > 0) await sleepMs(wait);
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), remaining);
    try {
      const res = await fetch(url, { ...init, signal: ctrl.signal });
      const { text, dropped } = await readBodyText(res);
      clearTimeout(timer);
      if (ctrl.signal.aborted) {
        throw new ProviderError(
          0,
          "O provedor demorou demais para responder (tempo-limite da chamada). Tente de novo.",
        );
      }
      if (!dropped) {
        if (
          TRANSIENT_HTTP_STATUSES.has(res.status) &&
          attempt < 2 &&
          Date.now() + 1000 < deadline
        ) {
          // Sobrecarga passageira do provedor (ex.: 503 "high demand"):
          // guarda a resposta e tenta de novo após a espera do topo do loop.
          lastTransient = { ok: res.ok, status: res.status, text };
          continue;
        }
        return { ok: res.ok, status: res.status, text };
      }
      lastErr = new Error("A conexão com o provedor caiu no meio da resposta.");
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof ProviderError) throw err;
      if (ctrl.signal.aborted) {
        throw new ProviderError(
          0,
          "O provedor demorou demais para responder (tempo-limite da chamada). Tente de novo.",
        );
      }
      lastErr = err;
    }
  }
  if (lastTransient) return lastTransient;
  if (lastErr === null || Date.now() >= deadline) {
    throw new ProviderError(
      0,
      "O provedor demorou demais para responder (tempo-limite da chamada). Tente de novo.",
    );
  }
  const detail = describeNetError(lastErr);
  throw new ProviderError(
    0,
    `Não consegui alcançar o provedor a partir do servidor da Nova, mesmo tentando de novo.${detail ? ` Detalhe técnico: ${detail}.` : ""} Tente de novo em alguns segundos.`,
  );
}

/** Junta os pedaços `data:` de uma resposta SSE, na ordem em que chegaram. */
function ssePayloads(body: string): string[] {
  const payloads: string[] = [];
  for (const line of body.split("\n")) {
    const t = line.trim();
    if (!t.startsWith("data:")) continue;
    const payload = t.slice("data:".length).trim();
    if (payload) payloads.push(payload);
  }
  return payloads;
}

function friendlyHttpError(provider: ProviderId, status: number, body: string): ProviderError {
  let detail = "";
  try {
    const parsed = JSON.parse(body) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof parsed.error === "string") detail = parsed.error;
    else if (parsed.error?.message) detail = parsed.error.message;
    else if (parsed.message) detail = parsed.message;
  } catch {
    detail = body.slice(0, 200);
  }
  detail = detail.replace(/\s+/g, " ").trim().slice(0, 300);
  const label = PROVIDER_LABEL[provider];
  if (status === 401 || status === 403) {
    return new ProviderError(
      status,
      `${label} respondeu HTTP ${status} — a chave foi recusada. Confira se a chave está certa, se é uma chave de API oficial do provedor e se a conta tem acesso e créditos.`,
    );
  }
  if (status === 404) {
    return new ProviderError(
      status,
      `${label} respondeu HTTP 404 — o modelo ou o endereço não foi encontrado.${detail ? ` Detalhe do provedor: ${detail}` : ""}`,
    );
  }
  if (status === 429) {
    return new ProviderError(
      status,
      `${label} respondeu HTTP 429 — limite de uso da sua conta atingido. Aguarde um pouco ou confira os limites no painel do provedor.`,
    );
  }
  if (status === 503) {
    return new ProviderError(
      status,
      `${label} respondeu HTTP 503 — o modelo está com alta demanda neste momento; esses picos costumam passar em instantes. A Nova já tentou de novo automaticamente antes de desistir.${detail ? ` Detalhe do provedor: ${detail}` : ""}`,
    );
  }
  if (status === 400 && /model/i.test(detail)) {
    return new ProviderError(
      status,
      `${label} recusou o modelo configurado: ${detail}`,
    );
  }
  return new ProviderError(
    status,
    `${label} respondeu HTTP ${status}.${detail ? ` Detalhe do provedor: ${detail}` : ""}`,
  );
}

/* ------------------------------------------------------- provider callers */

/** Extrai o texto de uma resposta OpenAI-style, em streaming (SSE) ou inteira. */
function openAiStyleText(body: string): string {
  const payloads = ssePayloads(body);
  if (payloads.length > 0) {
    let out = "";
    for (const payload of payloads) {
      if (payload === "[DONE]") continue;
      try {
        const chunk = JSON.parse(payload) as {
          choices?: Array<{ delta?: { content?: string } }>;
        };
        out += chunk.choices?.[0]?.delta?.content ?? "";
      } catch {
        // pedaço parcial ou de controle: ignora
      }
    }
    return out.trim();
  }
  try {
    const data = JSON.parse(body) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content?.trim() ?? "";
  } catch {
    return "";
  }
}

async function callOpenAiStyle(
  provider: ProviderId,
  key: string,
  model: string,
  baseUrl: string,
  system: string,
  messages: ChatMessage[],
  maxTokens = 2048,
): Promise<string> {
  const res = await fetchTextWithTimeout(
    `${baseUrl}/chat/completions`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        stream: true,
        messages: [
          { role: "system", content: system },
          ...messages.map((m) => ({ role: m.role, content: m.content })),
        ],
      }),
    },
    GENERATION_TIMEOUT_MS,
  );
  if (!res.ok) throw friendlyHttpError(provider, res.status, res.text);
  const text = openAiStyleText(res.text);
  if (!text) {
    throw new ProviderError(0, `${PROVIDER_LABEL[provider]} respondeu sem texto. Tente de novo.`);
  }
  return text;
}

/** Extrai o texto de uma resposta da Anthropic, em streaming (SSE) ou inteira. */
function anthropicText(body: string): string {
  const payloads = ssePayloads(body);
  if (payloads.length > 0) {
    let out = "";
    for (const payload of payloads) {
      try {
        const ev = JSON.parse(payload) as {
          type?: string;
          delta?: { type?: string; text?: string };
          error?: { message?: string };
        };
        if (ev.type === "error" && ev.error?.message) {
          throw new ProviderError(
            0,
            `A Anthropic interrompeu a resposta: ${ev.error.message}`,
          );
        }
        if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") {
          out += ev.delta.text ?? "";
        }
      } catch (err) {
        if (err instanceof ProviderError) throw err;
        // evento de controle ou parcial: ignora
      }
    }
    return out.trim();
  }
  try {
    const data = JSON.parse(body) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    return (data.content ?? [])
      .filter((b) => b.type === "text" && typeof b.text === "string")
      .map((b) => b.text as string)
      .join("\n")
      .trim();
  } catch {
    return "";
  }
}

async function callAnthropic(
  key: string,
  model: string,
  system: string,
  messages: ChatMessage[],
  maxTokens = 2048,
): Promise<string> {
  const res = await fetchTextWithTimeout(
    "https://api.anthropic.com/v1/messages",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        stream: true,
        system,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
      }),
    },
    GENERATION_TIMEOUT_MS,
  );
  if (!res.ok) throw friendlyHttpError("anthropic", res.status, res.text);
  const text = anthropicText(res.text);
  if (!text) {
    throw new ProviderError(0, "A Anthropic respondeu sem texto. Tente de novo.");
  }
  return text;
}

interface GeminiModelInfo {
  name: string; // sem o prefixo "models/"
  methods: string[];
}

async function geminiListModels(key: string): Promise<GeminiModelInfo[]> {
  const res = await fetchTextWithTimeout(
    "https://generativelanguage.googleapis.com/v1beta/models",
    { headers: { "x-goog-api-key": key } },
    LIST_MODELS_TIMEOUT_MS,
  );
  if (!res.ok) throw friendlyHttpError("google", res.status, res.text);
  const data = JSON.parse(res.text) as {
    models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
  };
  return (data.models ?? [])
    .map((m) => ({
      name: (m.name ?? "").replace(/^models\//, ""),
      methods: m.supportedGenerationMethods ?? [],
    }))
    .filter((m) => m.name.length > 0);
}

/* Preferência de modelos do Gemini quando é preciso escolher ou trocar:
   os atuais primeiro — incluindo o gemini-3.5-flash-lite, que o próprio
   Google indica na mensagem de erro de quem não acessa mais o 2.5 — e as
   gerações antigas (2.5/2.0/1.5) por último: elas continuam aparecendo na
   lista de modelos da chave, mas a geração devolve 404 "no longer
   available to new users" para contas novas, então tentar elas primeiro
   queima as tentativas de troca antes de chegar num modelo que funciona. */
const GEMINI_MODEL_PREFS = [
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.5-flash",
  "gemini-3-flash",
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "gemini-1.5-flash",
];

const GEMINI_LEGACY_PREFIXES = ["gemini-2.5", "gemini-2.0", "gemini-1.5", "gemini-1.0"];

function isGeminiLegacy(name: string): boolean {
  return GEMINI_LEGACY_PREFIXES.some((p) => name.startsWith(p));
}

function geminiPickModel(models: GeminiModelInfo[], configured: string): string {
  const usable = models.filter(
    (m) => m.methods.length === 0 || m.methods.includes("generateContent"),
  );
  const pool = usable.length > 0 ? usable : models;
  if (configured && pool.some((m) => m.name === configured)) return configured;
  for (const pref of GEMINI_MODEL_PREFS) {
    if (pool.some((m) => m.name === pref)) return pref;
  }
  const flash =
    pool.find(
      (m) =>
        m.name.includes("flash") &&
        !m.name.includes("image") &&
        !isGeminiLegacy(m.name),
    ) ?? pool.find((m) => m.name.includes("flash") && !m.name.includes("image"));
  if (flash) return flash.name;
  const any = pool.find((m) => !m.name.includes("image") && !m.name.includes("tts"));
  return any?.name ?? configured;
}

/**
 * Todos os modelos de conversa que a chave acessa, em ordem de preferência:
 * o configurado primeiro, depois os modelos atuais conhecidos (na ordem de
 * GEMINI_MODEL_PREFS), depois qualquer outro Flash atual da lista, qualquer
 * outro modelo de texto atual e, só no fim, as gerações antigas (2.5/2.0/
 * 1.5) — elas aparecem na lista mesmo quando a geração devolve 404 para a
 * conta, então ficam como último recurso. Usado para trocar de modelo
 * quando o escolhido foi aposentado para esta chave (404) ou está
 * sobrecarregado (503).
 */
function geminiOrderedCandidates(
  models: GeminiModelInfo[],
  configured: string,
): string[] {
  const usable = models.filter(
    (m) => m.methods.length === 0 || m.methods.includes("generateContent"),
  );
  const pool = usable.length > 0 ? usable : models;
  const names = pool.map((m) => m.name);
  const out: string[] = [];
  const push = (name: string | undefined) => {
    if (name && names.includes(name) && !out.includes(name)) out.push(name);
  };
  const isTextModel = (name: string) =>
    !name.includes("image") && !name.includes("tts") && !name.includes("embedding");
  push(configured);
  for (const pref of GEMINI_MODEL_PREFS) {
    push(pref);
  }
  for (const name of names) {
    if (name.includes("flash") && !name.includes("image") && !isGeminiLegacy(name)) {
      push(name);
    }
  }
  for (const name of names) {
    if (isTextModel(name) && !isGeminiLegacy(name)) push(name);
  }
  for (const name of names) {
    if (name.includes("flash") && !name.includes("image")) push(name);
  }
  for (const name of names) {
    if (isTextModel(name)) push(name);
  }
  return out;
}

type GeminiChunk = {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
  }>;
};

function geminiChunkText(chunk: GeminiChunk): string {
  return (chunk.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => p.thought !== true)
    .map((p) => p.text ?? "")
    .join("");
}

/** Extrai o texto de uma resposta do Gemini, em streaming (SSE) ou inteira. */
function geminiText(body: string): string {
  const payloads = ssePayloads(body);
  if (payloads.length > 0) {
    let out = "";
    for (const payload of payloads) {
      try {
        out += geminiChunkText(JSON.parse(payload) as GeminiChunk);
      } catch {
        // pedaço parcial ou de controle: ignora
      }
    }
    return out.trim();
  }
  try {
    return geminiChunkText(JSON.parse(body) as GeminiChunk).trim();
  } catch {
    return "";
  }
}

async function geminiGenerate(
  key: string,
  model: string,
  system: string,
  messages: ChatMessage[],
  maxTokens = 2048,
): Promise<string> {
  const contents = messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));
  const res = await fetchTextWithTimeout(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents,
        generationConfig: { maxOutputTokens: maxTokens },
      }),
    },
    GENERATION_TIMEOUT_MS,
  );
  if (!res.ok) throw friendlyHttpError("google", res.status, res.text);
  const text = geminiText(res.text);
  if (!text) {
    throw new ProviderError(
      0,
      "O Google (Gemini) respondeu sem texto — pode ser um bloqueio de segurança do modelo para esse pedido. Tente reformular a pergunta.",
    );
  }
  return text;
}

/**
 * Gera com o Gemini trocando de modelo sozinho quando o escolhido não
 * responde: modelo aposentado para esta chave (404 "no longer available",
 * como o gemini-2.5-flash para contas novas), limite atingido (429) ou
 * sobrecarga (503, que é por modelo, não global). Descobre os modelos que
 * a própria chave acessa e tenta os outros em ordem de preferência —
 * modelos atuais primeiro, gerações antigas por último — até 6 trocas,
 * antes de desistir. Usado pelo chat E pelo teste de conexão, para os dois
 * se comportarem igual. `knownModels` evita listar os modelos duas vezes
 * quando quem chama já listou (o teste de conexão lista para validar a
 * chave e escolher o modelo inicial).
 */
async function geminiGenerateWithFallback(
  key: string,
  configuredModel: string,
  system: string,
  messages: ChatMessage[],
  knownModels?: GeminiModelInfo[],
  maxTokens = 2048,
): Promise<{ text: string; modelUsed: string }> {
  try {
    return {
      text: await geminiGenerate(key, configuredModel, system, messages, maxTokens),
      modelUsed: configuredModel,
    };
  } catch (err) {
    const retriable =
      err instanceof ProviderError &&
      (err.status === 404 ||
        err.status === 429 ||
        err.status === 503 ||
        (err.status === 400 && /model/i.test(err.message)));
    if (!retriable) throw err;
    const models = knownModels ?? (await geminiListModels(key));
    const candidates = geminiOrderedCandidates(models, configuredModel).filter(
      (name) => name !== configuredModel,
    );
    let lastErr: unknown = err;
    for (const candidate of candidates.slice(0, 6)) {
      try {
        return {
          text: await geminiGenerate(key, candidate, system, messages, maxTokens),
          modelUsed: candidate,
        };
      } catch (candidateErr) {
        lastErr = candidateErr;
      }
    }
    throw lastErr;
  }
}

async function callGemini(
  key: string,
  configuredModel: string,
  system: string,
  messages: ChatMessage[],
  maxTokens = 2048,
): Promise<{ text: string; modelUsed: string }> {
  return geminiGenerateWithFallback(
    key,
    configuredModel,
    system,
    messages,
    undefined,
    maxTokens,
  );
}

/**
 * Orçamento de tokens de SAÍDA por modo. O Programar precisa de muito:
 * um site completo em um único HTML passa fácil de 4 mil tokens, e nos
 * modelos com raciocínio (Gemini 3, GPT-5 etc.) os tokens de pensamento
 * saem do MESMO orçamento — com o teto antigo de 2048 a resposta era
 * cortada no meio do CSS, a cerca ```html nunca fechava e a prévia do
 * projeto (que depende do bloco completo) nunca aparecia na conversa.
 */
function outputBudgetForMode(mode: string): number {
  if (mode === "codigo") return 32768;
  if (mode === "arquivo") return 8192;
  return 4096;
}

/**
 * A resposta parou no meio de um bloco de código? Mesmo com o orçamento
 * maior, um provedor pode encerrar a saída antes do fim (tokens de
 * raciocínio dividindo o teto, limite do próprio modelo): a cerca ```
 * final nunca fecha e o texto acaba dentro do código. É esse o sinal
 * usado para pedir a continuação e emendar as partes antes de salvar —
 * sem a emenda, a prévia abre um projeto quebrado (foi o que aconteceu
 * com o jogo de damas: a resposta antiga, do teto de 2048, parou no meio
 * do JavaScript e o jogo não rodava).
 */
function replyEndsMidBlock(text: string): boolean {
  const re = /```(\w*)\s*\n([\s\S]*?)```/g;
  let lastEnd = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    lastEnd = m.index + m[0].length;
  }
  const tail = text.slice(lastEnd);
  const open = tail.match(/```(\w*)[ \t]*\n/);
  if (!open || open.index === undefined) return false;
  return tail.slice(open.index + open[0].length).trim().length > 0;
}

const CONTINUATION_INSTRUCTION =
  "A sua resposta anterior foi cortada no meio do bloco de código, antes de terminar. " +
  "Continue EXATAMENTE do ponto onde ela parou: não repita nada do que já foi enviado, " +
  "não escreva explicações, frases novas nem outro bloco — só continue o código a partir " +
  "do corte e termine o arquivo por completo, fechando todas as tags e a cerca ``` no fim.";

/** Runs one engine and returns the reply text plus the model actually used. */
async function runEngine(
  ctx: Ctx,
  engine: Engine,
  system: string,
  messages: ChatMessage[],
  maxTokens = 2048,
): Promise<{ text: string; modelUsed: string }> {
  if (engine.kind === "builtin") {
    const transcript = messages
      .map((m) => `${m.role === "user" ? "Pessoa" : "Nova"}: ${m.content}`)
      .join("\n\n");
    const style =
      engine.model === "flash"
        ? "Seja rápida e direta."
        : engine.model === "pro"
          ? "Seja profunda e completa, sem enrolar."
          : "Seja especialmente criativa e cheia de ideias.";
    const out = await ctx.inference.complete(
      `Conversa até aqui:\n\n${transcript}\n\nEscreva apenas a próxima resposta da Nova à última mensagem da pessoa. ${style}`,
      { system, schema: z.object({ reply: z.string() }) },
    );
    return { text: out.reply.trim(), modelUsed: BUILTIN_LABEL[engine.model] };
  }

  const key = cleanKey(engine.apiKey);
  if (!key) {
    throw new ProviderError(0, "A chave de API está vazia depois da limpeza. Cole a chave de novo em Configurações → Chave de API.");
  }
  const model =
    cleanModel(engine.provider, engine.model) ||
    PROVIDER_DEFAULT_MODEL[engine.provider];
  const history = messages.filter((_, i) => i > 0 || messages[0]?.role === "user");

  switch (engine.provider) {
    case "anthropic":
      // Os Claude atuais aceitam 8192+ de saída; modelos antigos param em
      // 4096/8192 e a API rejeita um max_tokens acima do teto do modelo.
      return {
        text: await callAnthropic(key, model, system, history, Math.min(maxTokens, 8192)),
        modelUsed: model,
      };
    case "google":
      return await callGemini(key, model, system, history, maxTokens);
    default: {
      const base =
        engine.provider === "custom"
          ? cleanBaseUrl(engine.baseUrl)
          : PROVIDER_BASE[engine.provider];
      if (!base) {
        throw new ProviderError(0, "Informe a URL base do provedor personalizado em Configurações → Chave de API.");
      }
      return {
        text: await callOpenAiStyle(
          engine.provider,
          key,
          model,
          base,
          system,
          history,
          Math.min(maxTokens, 16384),
        ),
        modelUsed: model,
      };
    }
  }
}

/* --------------------------------------------------------------- memória */
/* A Nova lembra, no servidor, o que a pessoa pede para guardar e fatos
   claros ditos por ela ("meu nome é…", "lembra que…", "meu projeto é…").
   As lembranças entram no contexto de toda resposta e a pessoa pode ver,
   adicionar e apagar tudo em Configurações → Seus dados. */

async function loadMemoriesText(ctx: Ctx): Promise<string> {
  try {
    const db = ctx.db<typeof schema>();
    const rows = await db
      .select({ content: schema.memories.content })
      .from(schema.memories)
      .orderBy(asc(schema.memories.id))
      .limit(30);
    if (rows.length === 0) return "";
    return `\nCoisas que você lembra desta pessoa (use quando for relevante, sem recitar à toa): ${rows.map((r) => r.content).join("; ")}.`;
  } catch {
    return "";
  }
}

async function rememberFromText(ctx: Ctx, text: string): Promise<void> {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return;
  const found: string[] = [];
  const name = t.match(/(?:meu nome é|me chamo)\s+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ' ]{1,38})/i);
  if (name?.[1]) found.push(`Nome: ${name[1].trim()}`);
  const explicit = t.match(/(?:lembra que|lembre que|lembre-se de que|anota que|guarda que|não esquece que)\s+(.{4,220})/i);
  if (explicit?.[1]) found.push(explicit[1].trim().replace(/\.$/, ""));
  const project = t.match(/(?:meu projeto(?: atual)? é|estou (?:criando|fazendo|montando|trabalhando em|desenvolvendo))\s+(.{4,180})/i);
  if (project?.[1]) found.push(`Projeto: ${project[1].trim().replace(/\.$/, "")}`);
  const pref = t.match(/(?:eu prefiro|prefiro|eu gosto de|adoro)\s+(.{3,140})/i);
  if (pref?.[1] && !explicit) found.push(`Preferência: ${pref[1].trim().replace(/\.$/, "")}`);
  if (found.length === 0) return;
  try {
    const db = ctx.db<typeof schema>();
    const existing = await db
      .select({ content: schema.memories.content })
      .from(schema.memories)
      .limit(120);
    const known = new Set(existing.map((r) => r.content.toLowerCase()));
    for (const content of found) {
      if (known.has(content.toLowerCase())) continue;
      if (existing.length + found.indexOf(content) >= 120) break;
      await db.insert(schema.memories).values({ content });
      known.add(content.toLowerCase());
    }
  } catch {
    // memória indisponível neste banco: a conversa segue sem guardar
  }
}

/* ------------------------------------------------------------ persistence */

async function ensureConversation(
  ctx: Ctx,
  conversationId: number | null,
  firstUserText: string,
  mode: string,
  label: string,
): Promise<number> {
  const db = ctx.db<typeof schema>();
  if (conversationId != null) {
    const existing = await db
      .select({ id: schema.conversations.id })
      .from(schema.conversations)
      .where(eq(schema.conversations.id, conversationId))
      .limit(1);
    if (existing.length > 0) return conversationId;
  }
  const title =
    firstUserText.replace(/\s+/g, " ").trim().slice(0, 60) || "Nova conversa";
  const inserted = await db
    .insert(schema.conversations)
    .values({ title, mode, engineLabel: label })
    .returning({ id: schema.conversations.id });
  const row = inserted[0];
  if (!row) throw new Error("Não foi possível criar a conversa.");
  return row.id;
}

async function touchConversation(
  ctx: Ctx,
  conversationId: number,
  label: string,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db
    .update(schema.conversations)
    .set({ updatedAt: new Date(), engineLabel: label })
    .where(eq(schema.conversations.id, conversationId));
}

/* ------------------------------------------------------------ responses */

const chatReplyResponse = z.object({
  ok: z.boolean(),
  text: z.string(),
  engineLabel: z.string(),
  modelUsed: z.string(),
  usedFallback: z.boolean(),
  fallbackReason: z.string(),
  conversationId: z.number(),
  messageId: z.number(),
});

const discardReplyResponse = z.object({
  ok: z.literal(true),
  conversationDeleted: z.boolean(),
});

const testConnectionResponse = z.object({
  ok: z.boolean(),
  message: z.string(),
  modelUsed: z.string(),
});

const generateImageResponse = z.object({
  ok: z.boolean(),
  url: z.string(),
  caption: z.string(),
  conversationId: z.number(),
  messageId: z.number(),
});

const FILE_FORMATS_SERVER = {
  txt: { ext: "txt", mime: "text/plain;charset=utf-8", label: "Texto" },
  md: { ext: "md", mime: "text/markdown;charset=utf-8", label: "Markdown" },
  pdf: { ext: "pdf", mime: "application/pdf", label: "PDF" },
  docx: {
    ext: "docx",
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    label: "Word",
  },
  html: { ext: "html", mime: "text/html;charset=utf-8", label: "HTML" },
  csv: { ext: "csv", mime: "text/csv;charset=utf-8", label: "CSV" },
  json: { ext: "json", mime: "application/json;charset=utf-8", label: "JSON" },
} as const;
type FileFormatIdServer = keyof typeof FILE_FORMATS_SERVER;

function fileFormatInstruction(format: FileFormatIdServer): string {
  switch (format) {
    case "txt":
      return "Formato do arquivo: TEXTO SIMPLES (.txt). Escreva apenas texto puro, sem markdown, sem asteriscos de formatação, sem cercas de código. Use quebras de linha e, se ajudar, linhas de traços para separar seções.";
    case "md":
      return "Formato do arquivo: MARKDOWN (.md). Use títulos com #, listas, negrito e o que mais ajudar. Entregue só o documento markdown, sem cercas de código ao redor do documento inteiro.";
    case "pdf":
      return "Formato do arquivo: documento PDF (.pdf). Escreva o documento em texto estruturado com markdown leve: '# ' para o título principal, '## ' para subtítulos, '- ' para itens de lista e **negrito** para destaques. Entregue SOMENTE o documento, sem cercas de código e sem explicações: o servidor da Nova vai montar um PDF de verdade, paginado, a partir desse texto.";
    case "docx":
      return "Formato do arquivo: documento do WORD (.docx). Escreva o documento em texto estruturado com markdown leve: '# ' para o título principal, '## ' para subtítulos, '- ' para itens de lista e **negrito** para destaques. Entregue SOMENTE o documento, sem cercas de código e sem explicações: o servidor da Nova vai montar um arquivo .docx de verdade, editável no Word, a partir desse texto.";
    case "html":
      return "Formato do arquivo: HTML (.html). Entregue um documento HTML completo e válido, começando com <!DOCTYPE html>, com CSS embutido em <style> no <head>, visual bonito e responsivo, pronto para abrir no navegador. Sem cercas de código.";
    case "csv":
      return "Formato do arquivo: CSV (.csv). Entregue SOMENTE linhas CSV: primeira linha com os cabeçalhos das colunas, valores separados por vírgula, campos com vírgula ou quebra de linha entre aspas duplas. Sem explicações, sem cercas de código.";
    case "json":
      return "Formato do arquivo: JSON (.json). Entregue SOMENTE JSON válido, sem comentários, sem cercas de código, sem texto antes ou depois. Estruture os dados de forma clara.";
  }
}

/** Formato pedido no próprio texto do prompt ("em PDF", "arquivo Word",
 *  ".docx") vence o formato selecionado nos botões. */
function detectFormatFromPrompt(
  prompt: string,
  requested: FileFormatIdServer,
): FileFormatIdServer {
  const t = ` ${prompt.toLowerCase()} `;
  if (/\.pdf\b/.test(t) || /\bpdf\b/.test(t)) return "pdf";
  if (/\.docx\b/.test(t) || /\bdocx\b/.test(t) || /\bword\b/.test(t)) return "docx";
  if (/\.csv\b/.test(t) || /\bcsv\b/.test(t)) return "csv";
  if (/\.json\b/.test(t) || /\bjson\b/.test(t)) return "json";
  if (/\.html\b/.test(t) || /\bhtml\b/.test(t)) return "html";
  if (/\.md\b/.test(t) || /\bmarkdown\b/.test(t)) return "md";
  if (/\.txt\b/.test(t) || /\btxt\b/.test(t)) return "txt";
  return requested;
}

function cleanFileContent(raw: string, format: FileFormatIdServer): string {
  let text = raw.trim();
  // Remove cerca de código que envolve o documento inteiro, se o modelo insistir.
  const fenced = text.match(/^```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)\n?```$/);
  if (fenced?.[1]) text = fenced[1].trim();
  if (format === "json") {
    // Se vier texto ao redor, tenta recortar do primeiro { ou [ até o último } ou ].
    try {
      JSON.parse(text);
    } catch {
      const firstObj = text.indexOf("{");
      const firstArr = text.indexOf("[");
      const starts = [firstObj, firstArr].filter((n) => n >= 0);
      if (starts.length > 0) {
        const start = Math.min(...starts);
        const end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
        if (end > start) {
          const candidate = text.slice(start, end + 1);
          try {
            text = JSON.stringify(JSON.parse(candidate), null, 2);
          } catch {
            text = candidate;
          }
        }
      }
    }
  }
  return text;
}

/* ------------------------------------------- PDF / Word de verdade */
/* O texto do modelo (markdown leve) vira documento binário válido no
   servidor: PDF montado com pdf-lib e .docx (OOXML) montado com a lib
   docx — nada de texto puro renomeado para .pdf/.docx. */

interface InlineRun {
  text: string;
  bold: boolean;
}

/** Divide uma linha em trechos normais e **negritos** (e limpa `código`). */
function parseInlineRuns(line: string): InlineRun[] {
  const runs: InlineRun[] = [];
  const parts = line.split(/(\*\*[^*]+\*\*)/g);
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      runs.push({ text: part.slice(2, -2), bold: true });
    } else {
      runs.push({ text: part.replace(/\*\*/g, "").replace(/`/g, ""), bold: false });
    }
  }
  return runs.length > 0 ? runs : [{ text: "", bold: false }];
}

type DocBlock =
  | { kind: "title" | "h2" | "h3" | "para"; runs: InlineRun[] }
  | { kind: "bullet"; runs: InlineRun[] }
  | { kind: "blank" };

function parseDocBlocks(content: string): DocBlock[] {
  const blocks: DocBlock[] = [];
  for (const rawLine of content.replace(/\r\n/g, "\n").split("\n")) {
    const line = rawLine.trim();
    if (!line) {
      blocks.push({ kind: "blank" });
    } else if (line.startsWith("### ")) {
      blocks.push({ kind: "h3", runs: parseInlineRuns(line.slice(4)) });
    } else if (line.startsWith("## ")) {
      blocks.push({ kind: "h2", runs: parseInlineRuns(line.slice(3)) });
    } else if (line.startsWith("# ")) {
      blocks.push({ kind: "title", runs: parseInlineRuns(line.slice(2)) });
    } else if (/^[-*•]\s+/.test(line)) {
      blocks.push({ kind: "bullet", runs: parseInlineRuns(line.replace(/^[-*•]\s+/, "")) });
    } else {
      blocks.push({ kind: "para", runs: parseInlineRuns(line.replace(/^---+$|^\*\*\*+$/, "—")) });
    }
  }
  // Sem linhas em branco sobrando nas bordas.
  while (blocks.length > 0 && blocks[0]?.kind === "blank") blocks.shift();
  while (blocks.length > 0 && blocks[blocks.length - 1]?.kind === "blank") blocks.pop();
  return blocks;
}

/** As fontes padrão do PDF só cobrem WinAnsi: troca a pontuação comum
 *  pelos equivalentes e descarta o que não dá para desenhar (emoji etc). */
function toWinAnsiSafe(text: string): string {
  const map: Record<string, string> = {
    "—": "-",
    "–": "-",
    "“": '"',
    "”": '"',
    "‘": "'",
    "’": "'",
    "…": "...",
    "•": "-",
    "→": "->",
    "←": "<-",
    " ": " ",
  };
  let out = "";
  for (const ch of text) {
    const mapped = map[ch];
    if (mapped !== undefined) {
      out += mapped;
      continue;
    }
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 32 && code <= 255 && code !== 127) out += ch;
    else if (ch === "\t") out += " ";
  }
  return out;
}

interface WrappedLine {
  runs: InlineRun[];
}

/** Quebra os trechos em linhas que cabem na largura, medindo com a fonte real. */
function wrapRuns(
  runs: InlineRun[],
  regular: PDFFont,
  bold: PDFFont,
  size: number,
  maxWidth: number,
): WrappedLine[] {
  interface Word {
    text: string;
    bold: boolean;
    spaceBefore: boolean;
  }
  const words: Word[] = [];
  for (const run of runs) {
    const safe = toWinAnsiSafe(run.text);
    const tokens = safe.split(/(\s+)/);
    let pendingSpace = false;
    for (const token of tokens) {
      if (!token) continue;
      if (/^\s+$/.test(token)) {
        pendingSpace = true;
        continue;
      }
      words.push({ text: token, bold: run.bold, spaceBefore: pendingSpace && words.length > 0 });
      pendingSpace = false;
    }
  }
  if (words.length === 0) return [{ runs: [{ text: "", bold: false }] }];
  const widthOf = (text: string, isBold: boolean) =>
    (isBold ? bold : regular).widthOfTextAtSize(text, size);
  const spaceWidth = regular.widthOfTextAtSize(" ", size);
  const lines: WrappedLine[] = [];
  let current: Word[] = [];
  let currentWidth = 0;
  const flush = () => {
    if (current.length === 0) return;
    const merged: InlineRun[] = [];
    for (const w of current) {
      const text = (w.spaceBefore ? " " : "") + w.text;
      const last = merged[merged.length - 1];
      if (last && last.bold === w.bold) last.text += text;
      else merged.push({ text, bold: w.bold });
    }
    lines.push({ runs: merged });
    current = [];
    currentWidth = 0;
  };
  for (const word of words) {
    const wordWidth = widthOf(word.text, word.bold);
    const extra = (current.length > 0 && word.spaceBefore ? spaceWidth : 0) + wordWidth;
    if (current.length > 0 && currentWidth + extra > maxWidth) flush();
    // Palavra maior que a linha: entra sozinha mesmo assim (não trava).
    current.push(word);
    currentWidth += (current.length > 1 && word.spaceBefore ? spaceWidth : 0) + wordWidth;
  }
  flush();
  return lines;
}

async function buildPdfBytes(content: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle("Documento gerado pela Nova");
  doc.setCreator("Nova IA");
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const boldFont = await doc.embedFont(StandardFonts.HelveticaBold);
  const PAGE_W = 595.28;
  const PAGE_H = 841.89;
  const MARGIN = 56;
  const MAX_W = PAGE_W - MARGIN * 2;
  const ink = rgb(0.13, 0.1, 0.07);
  let page = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN;

  const ensureSpace = (needed: number) => {
    if (y - needed < MARGIN) {
      page = doc.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - MARGIN;
    }
  };

  const drawWrapped = (
    runs: InlineRun[],
    size: number,
    baseBold: boolean,
    indent: number,
    gapAfter: number,
  ) => {
    const effective = runs.map((r) => ({ text: r.text, bold: baseBold || r.bold }));
    const lines = wrapRuns(effective, regular, boldFont, size, MAX_W - indent);
    const lineHeight = size * 1.45;
    for (const line of lines) {
      ensureSpace(lineHeight);
      y -= size;
      let x = MARGIN + indent;
      for (const run of line.runs) {
        const font = run.bold ? boldFont : regular;
        const safe = toWinAnsiSafe(run.text);
        if (safe) {
          page.drawText(safe, { x, y, size, font, color: ink });
          x += font.widthOfTextAtSize(safe, size);
        }
      }
      y -= lineHeight - size;
    }
    y -= gapAfter;
  };

  for (const block of parseDocBlocks(content)) {
    switch (block.kind) {
      case "blank":
        y -= 7;
        break;
      case "title":
        ensureSpace(34);
        y -= 6;
        drawWrapped(block.runs, 21, true, 0, 12);
        break;
      case "h2":
        ensureSpace(26);
        y -= 4;
        drawWrapped(block.runs, 15, true, 0, 8);
        break;
      case "h3":
        ensureSpace(22);
        drawWrapped(block.runs, 12.5, true, 0, 6);
        break;
      case "bullet": {
        const bulletRuns: InlineRun[] = [
          { text: "-  ", bold: false },
          ...block.runs,
        ];
        drawWrapped(bulletRuns, 11, false, 10, 3);
        break;
      }
      default:
        drawWrapped(block.runs, 11, false, 0, 6);
    }
  }
  return await doc.save();
}

async function buildDocxBytes(content: string): Promise<Uint8Array> {
  const children: Paragraph[] = [];
  for (const block of parseDocBlocks(content)) {
    if (block.kind === "blank") {
      children.push(new Paragraph({ children: [] }));
      continue;
    }
    const runs = block.runs.map(
      (r) => new TextRun({ text: r.text, bold: r.bold }),
    );
    if (block.kind === "title") {
      children.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: runs }));
    } else if (block.kind === "h2") {
      children.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: runs }));
    } else if (block.kind === "h3") {
      children.push(new Paragraph({ heading: HeadingLevel.HEADING_3, children: runs }));
    } else if (block.kind === "bullet") {
      children.push(new Paragraph({ children: runs, bullet: { level: 0 } }));
    } else {
      // Linhas numeradas ("1. item") viram parágrafo comum com o número.
      children.push(new Paragraph({ children: runs }));
    }
  }
  if (children.length === 0) {
    children.push(new Paragraph({ children: [new TextRun(content)] }));
  }
  const docx = new DocxDocument({
    creator: "Nova IA",
    title: "Documento gerado pela Nova",
    sections: [{ children }],
  });
  const buf = await Packer.toBuffer(docx);
  return new Uint8Array(buf);
}

function slugifyFileBase(prompt: string): string {
  const slug = prompt
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 42)
    .replace(/-+$/g, "");
  return slug || "arquivo-nova";
}

const generateFileResponse = z.object({
  ok: z.boolean(),
  url: z.string(),
  fileName: z.string(),
  mimeType: z.string(),
  caption: z.string(),
  modelUsed: z.string(),
  usedFallback: z.boolean(),
  fallbackReason: z.string(),
  conversationId: z.number(),
  messageId: z.number(),
});

const analyzeAttachmentResponse = z.object({
  ok: z.boolean(),
  text: z.string(),
  engineLabel: z.string(),
  usedFallback: z.boolean(),
  fallbackReason: z.string(),
  conversationId: z.number(),
  messageId: z.number(),
});

const compareRepliesResponse = z.object({
  a: z.object({ label: z.string(), text: z.string(), error: z.string() }),
  b: z.object({ label: z.string(), text: z.string(), error: z.string() }),
  conversationId: z.number().nullable(),
  messageId: z.number().nullable(),
});

/* --------------------------------------------------------------- actions */

export const Actions = {
  listConversations: defineAction({
    description: "Lista as conversas salvas da Nova, da mais recente para a mais antiga.",
    request: z.object({ limit: z.number().int().positive().max(100).default(50) }),
    response: z.object({
      conversations: z.array(
        z.object({
          id: z.number(),
          title: z.string(),
          mode: z.string(),
          engineLabel: z.string(),
          updatedAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.conversations)
        .orderBy(desc(schema.conversations.updatedAt))
        .limit(args.limit);
      return {
        conversations: rows.map((r) => ({
          id: r.id,
          title: r.title,
          mode: r.mode,
          engineLabel: r.engineLabel,
          updatedAt: r.updatedAt.toISOString(),
        })),
      };
    },
  }),

  getMessages: defineAction({
    description: "Lê as mensagens de uma conversa, em ordem cronológica.",
    request: z.object({ conversationId: z.number().int().positive() }),
    response: z.object({
      messages: z.array(
        z.object({
          id: z.number(),
          role: z.enum(["user", "assistant"]),
          content: z.string(),
          engineLabel: z.string(),
          imageUrl: z.string().nullable(),
          fileUrl: z.string().nullable(),
          fileName: z.string().nullable(),
          fileMimeType: z.string().nullable(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.conversationId, args.conversationId))
        .orderBy(asc(schema.messages.id));
      return {
        messages: rows.map((r) => ({
          id: r.id,
          role: r.role,
          content: r.content,
          engineLabel: r.engineLabel,
          imageUrl: r.imageUrl,
          fileUrl: r.fileUrl ?? null,
          fileName: r.fileName ?? null,
          fileMimeType: r.fileMimeType ?? null,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  }),

  deleteConversation: defineAction({
    description: "Apaga uma conversa e todas as mensagens dela.",
    request: z.object({ conversationId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<z.infer<typeof deleteOkResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.messages)
        .where(eq(schema.messages.conversationId, args.conversationId));
      await db
        .delete(schema.conversations)
        .where(eq(schema.conversations.id, args.conversationId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  discardReply: defineAction({
    description:
      "Descarta a resposta de um envio que a pessoa cancelou enquanto a Nova ainda estava gerando: apaga a mensagem da IA, a mensagem da pessoa que a originou e qualquer imagem ou arquivo ligado a ela; se a conversa ficar vazia, apaga a conversa também.",
    request: z.object({
      conversationId: z.number().int().positive(),
      messageId: z.number().int().positive(),
    }),
    response: discardReplyResponse,
    async handler(ctx, args): Promise<z.infer<typeof discardReplyResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.messages)
        .where(
          and(
            eq(schema.messages.id, args.messageId),
            eq(schema.messages.conversationId, args.conversationId),
          ),
        )
        .limit(1);
      const msg = rows[0];
      if (!msg) return { ok: true, conversationDeleted: false };
      // Imagem ligada à resposta descartada sai da galeria e do armazenamento.
      if (msg.imageBlobKey) {
        await db
          .delete(schema.gallery)
          .where(eq(schema.gallery.blobKey, msg.imageBlobKey));
        try {
          await ctx.blobs.delete(msg.imageBlobKey);
        } catch {
          // blob já removido: segue o descarte
        }
      }
      // Arquivo ligado à resposta descartada sai da lista e do armazenamento.
      if (msg.fileBlobKey) {
        try {
          await db
            .delete(schema.files)
            .where(eq(schema.files.blobKey, msg.fileBlobKey));
        } catch {
          // tabela de arquivos indisponível neste banco: segue o descarte
        }
        try {
          await ctx.blobs.delete(msg.fileBlobKey);
        } catch {
          // blob já removido: segue o descarte
        }
      }
      // A mensagem da pessoa imediatamente antes da resposta é o envio
      // cancelado — ela sai junto, para a conversa ficar como estava antes.
      const prev = await db
        .select({ id: schema.messages.id, role: schema.messages.role })
        .from(schema.messages)
        .where(
          and(
            eq(schema.messages.conversationId, args.conversationId),
            lt(schema.messages.id, args.messageId),
          ),
        )
        .orderBy(desc(schema.messages.id))
        .limit(1);
      await db
        .delete(schema.messages)
        .where(eq(schema.messages.id, args.messageId));
      if (prev[0]?.role === "user") {
        await db
          .delete(schema.messages)
          .where(eq(schema.messages.id, prev[0].id));
      }
      const remaining = await db
        .select({ id: schema.messages.id })
        .from(schema.messages)
        .where(eq(schema.messages.conversationId, args.conversationId))
        .limit(1);
      let conversationDeleted = false;
      if (remaining.length === 0) {
        await db
          .delete(schema.conversations)
          .where(eq(schema.conversations.id, args.conversationId));
        conversationDeleted = true;
      }
      ctx.invalidateQueries();
      return { ok: true, conversationDeleted };
    },
  }),

  clearAllData: defineAction({
    description: "Apaga todas as conversas, mensagens, imagens da galeria e arquivos gerados da Nova.",
    request: z.object({}),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx): Promise<z.infer<typeof deleteOkResponse>> {
      const db = ctx.db<typeof schema>();
      const galleryRows = await db
        .select({ blobKey: schema.gallery.blobKey })
        .from(schema.gallery);
      for (const row of galleryRows) {
        try {
          await ctx.blobs.delete(row.blobKey);
        } catch {
          // blob já removido; segue a limpeza
        }
      }
      try {
        const fileRows = await db
          .select({ blobKey: schema.files.blobKey })
          .from(schema.files);
        for (const row of fileRows) {
          try {
            await ctx.blobs.delete(row.blobKey);
          } catch {
            // blob já removido; segue a limpeza
          }
        }
        await db.delete(schema.files);
      } catch {
        // tabela de arquivos ainda não migrada neste banco: segue a limpeza
      }
      await db.delete(schema.messages);
      await db.delete(schema.gallery);
      await db.delete(schema.conversations);
      try {
        await db.delete(schema.memories);
        await db.delete(schema.publications);
      } catch {
        // tabelas novas ainda não migradas neste banco: segue a limpeza
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  listGallery: defineAction({
    description: "Lista as imagens geradas pela Nova, da mais recente para a mais antiga.",
    request: z.object({ limit: z.number().int().positive().max(100).default(60) }),
    response: z.object({
      images: z.array(
        z.object({
          id: z.number(),
          prompt: z.string(),
          url: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.gallery)
        .orderBy(desc(schema.gallery.id))
        .limit(args.limit);
      return {
        images: rows.map((r) => ({
          id: r.id,
          prompt: r.prompt,
          url: r.url,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  }),

  testConnection: defineAction({
    description:
      "Testa de verdade uma chave de API de provedor (OpenAI, Anthropic, Google Gemini, xAI, OpenRouter ou personalizado) a partir do servidor, com uma conversa mínima, e devolve o modelo que respondeu.",
    request: z.object({
      provider: providerEnum,
      apiKey: z.string().min(1).max(500),
      model: z.string().max(200),
      baseUrl: z.string().max(300).optional(),
    }),
    response: testConnectionResponse,
    async handler(ctx, args): Promise<z.infer<typeof testConnectionResponse>> {
      void ctx;
      const key = cleanKey(args.apiKey);
      if (!key) {
        return {
          ok: false,
          message:
            "A chave ficou vazia depois da limpeza automática. Cole só a chave, sem texto ao redor.",
          modelUsed: "",
        };
      }
      const configured =
        cleanModel(args.provider, args.model) ||
        PROVIDER_DEFAULT_MODEL[args.provider];
      const probe: ChatMessage[] = [{ role: "user", content: "Responda apenas: ok" }];
      const system = "Você é um teste de conexão. Responda de forma mínima.";
      try {
        if (args.provider === "google") {
          // Lista os modelos que a chave acessa (valida a chave) e escolhe um
          // modelo real antes de conversar — nada de nome fixo aposentado.
          const models = await geminiListModels(key);
          const picked = geminiPickModel(models, configured);
          if (!picked) {
            return {
              ok: false,
              message:
                "A chave foi aceita, mas a conta não lista nenhum modelo de conversa disponível.",
              modelUsed: "",
            };
          }
          // Gera com a MESMA troca automática de modelo do chat: se o modelo
          // escolhido não responde para esta chave — aposentado para contas
          // novas (404), limite (429) ou sobrecarga (503) — tenta os outros
          // modelos que a chave acessa antes de declarar o teste falho.
          // Antes, o teste só desviava em 503/429 e um 404 de modelo
          // aposentado (ex.: gemini-2.5-flash) reprovava a conexão inteira.
          const { modelUsed: used } = await geminiGenerateWithFallback(
            key,
            picked,
            system,
            probe,
            models,
          );
          return {
            ok: true,
            message:
              used !== configured
                ? `Conexão funcionando. O modelo configurado não estava disponível para esta chave, então a Nova escolheu ${used} — já deixei ele salvo nesta conexão.`
                : `Conexão funcionando — o Gemini respondeu com o modelo ${used}.`,
            modelUsed: used,
          };
        }
        if (args.provider === "anthropic") {
          await callAnthropic(key, configured, system, probe);
          return {
            ok: true,
            message: `Conexão funcionando — o Claude respondeu com o modelo ${configured}.`,
            modelUsed: configured,
          };
        }
        const base =
          args.provider === "custom"
            ? cleanBaseUrl(args.baseUrl)
            : PROVIDER_BASE[args.provider];
        if (!base) {
          return {
            ok: false,
            message: "Informe a URL base do provedor personalizado (ex.: https://api.exemplo.com/v1).",
            modelUsed: "",
          };
        }
        await callOpenAiStyle(args.provider, key, configured, base, system, probe);
        return {
          ok: true,
          message: `Conexão funcionando — ${PROVIDER_LABEL[args.provider]} respondeu com o modelo ${configured}.`,
          modelUsed: configured,
        };
      } catch (err) {
        return {
          ok: false,
          message:
            err instanceof Error
              ? err.message
              : "O teste falhou por um motivo desconhecido. Tente de novo.",
          modelUsed: "",
        };
      }
    },
  }),

  chatReply: defineAction({
    description:
      "Envia a conversa para o motor escolhido (modelo embutido da Nova ou uma IA conectada pela chave de API do usuário), chama o provedor a partir do servidor, salva as mensagens e devolve a resposta. Se a IA conectada falhar, responde com o motor embutido e avisa o motivo.",
    request: z.object({
      conversationId: z.number().int().positive().nullable(),
      mode: z.string().max(30).default("chat"),
      userName: z.string().max(60).default(""),
      engine: engineSchema,
      messages: z.array(chatMessageSchema).min(1).max(60),
    }),
    response: chatReplyResponse,
    async handler(ctx, args): Promise<z.infer<typeof chatReplyResponse>> {
      const db = ctx.db<typeof schema>();
      const lastUser = [...args.messages].reverse().find((m) => m.role === "user");
      const label = engineLabel(args.engine);
      const conversationId = await ensureConversation(
        ctx,
        args.conversationId,
        lastUser?.content ?? "",
        args.mode,
        label,
      );
      await db.insert(schema.messages).values({
        conversationId,
        role: "user",
        content: lastUser?.content ?? "",
        engineLabel: "",
      });
      // Memória da Nova: guarda o que a pessoa pediu/falou de si e usa as
      // lembranças salvas como contexto desta resposta.
      await rememberFromText(ctx, lastUser?.content ?? "");

      const system = novaSystem(args.mode, args.userName) + (await loadMemoriesText(ctx));
      const maxTokens = outputBudgetForMode(args.mode);
      let text = "";
      let modelUsed = label;
      let usedFallback = false;
      let fallbackReason = "";
      try {
        const out = await runEngine(ctx, args.engine, system, args.messages, maxTokens);
        text = out.text;
        modelUsed =
          args.engine.kind === "api"
            ? `${PROVIDER_LABEL[args.engine.provider]} · ${out.modelUsed}`
            : out.modelUsed;
      } catch (err) {
        const reason =
          err instanceof Error ? err.message : "Erro desconhecido ao chamar a IA conectada.";
        if (args.engine.kind === "api") {
          // Não deixa a pessoa sem resposta: o motor embutido da Nova assume,
          // e o motivo da falha volta junto para ser mostrado no chat.
          usedFallback = true;
          fallbackReason = reason;
          try {
            const out = await runEngine(
              ctx,
              { kind: "builtin", model: "flash" },
              system,
              args.messages,
              maxTokens,
            );
            text = out.text;
            modelUsed = "Nova Flash (motor embutido)";
          } catch {
            text =
              "Não consegui responder agora — a sua IA conectada falhou e o motor embutido da Nova também não respondeu. Tente de novo em alguns segundos.";
            modelUsed = "Nova";
          }
        } else {
          text =
            "Não consegui responder agora — o motor da Nova falhou nesta tentativa. Tente de novo em alguns segundos.";
          modelUsed = "Nova";
          fallbackReason = reason;
        }
      }

      /* Resposta cortada no meio do código: pede a continuação ao MESMO
         motor que respondeu e emenda as partes ANTES de salvar, para o
         projeto chegar inteiro e funcionando. Até 2 rodadas; se a
         continuação falhar, fica o que já chegou (a prévia avisa que o
         projeto está incompleto, em vez de fingir que está tudo bem). */
      if (replyEndsMidBlock(text)) {
        const engineThatAnswered: Engine =
          usedFallback || args.engine.kind === "builtin"
            ? { kind: "builtin", model: "flash" }
            : args.engine;
        for (let round = 0; round < 2 && replyEndsMidBlock(text); round++) {
          try {
            const cont = await runEngine(
              ctx,
              engineThatAnswered,
              system,
              [
                ...args.messages,
                { role: "assistant" as const, content: text },
                { role: "user" as const, content: CONTINUATION_INSTRUCTION },
              ],
              maxTokens,
            );
            const piece = cont.text.trim();
            if (!piece) break;
            text = `${text.replace(/\s+$/, "")}\n${piece}`;
          } catch {
            break;
          }
        }
      }

      const inserted = await db
        .insert(schema.messages)
        .values({
          conversationId,
          role: "assistant",
          content: text,
          engineLabel: modelUsed,
        })
        .returning({ id: schema.messages.id });
      await touchConversation(ctx, conversationId, modelUsed);
      ctx.invalidateQueries();
      return {
        ok: true,
        text,
        engineLabel: label,
        modelUsed,
        usedFallback,
        fallbackReason,
        conversationId,
        messageId: inserted[0]?.id ?? 0,
      };
    },
  }),

  generateImage: defineAction({
    description:
      "Gera uma imagem de verdade a partir do pedido da pessoa, salva na galeria da Nova e registra a troca na conversa.",
    request: z.object({
      conversationId: z.number().int().positive().nullable(),
      prompt: z.string().min(1).max(1000),
      orientation: z.enum(["square", "landscape", "portrait"]).default("square"),
    }),
    response: generateImageResponse,
    async handler(ctx, args): Promise<z.infer<typeof generateImageResponse>> {
      const db = ctx.db<typeof schema>();
      const conversationId = await ensureConversation(
        ctx,
        args.conversationId,
        args.prompt,
        "imagem",
        "Nova Imagem",
      );
      await db.insert(schema.messages).values({
        conversationId,
        role: "user",
        content: args.prompt,
        engineLabel: "",
      });
      const media = await ctx.tool.generate_media(
        `Ilustração digital de alta qualidade, rica em detalhes, cores quentes e composição caprichada, sem nenhum texto, letra ou marca d'água: ${args.prompt}`,
        { orientation: args.orientation },
      );
      const caption = `Pronto! Criei esta imagem a partir do seu pedido: “${args.prompt}”. Quer outra versão? É só pedir um ajuste — cores, estilo, cenário…`;
      const inserted = await db
        .insert(schema.messages)
        .values({
          conversationId,
          role: "assistant",
          content: caption,
          engineLabel: "Nova Imagem",
          imageBlobKey: media.blobKey,
          imageUrl: media.url,
        })
        .returning({ id: schema.messages.id });
      await db.insert(schema.gallery).values({
        prompt: args.prompt,
        blobKey: media.blobKey,
        url: media.url,
        conversationId,
      });
      await touchConversation(ctx, conversationId, "Nova Imagem");
      ctx.invalidateQueries();
      return {
        ok: true,
        url: media.url,
        caption,
        conversationId,
        messageId: inserted[0]?.id ?? 0,
      };
    },
  }),

  listFiles: defineAction({
    description: "Lista os arquivos gerados pela Nova, do mais recente para o mais antigo.",
    request: z.object({ limit: z.number().int().positive().max(100).default(60) }),
    response: z.object({
      files: z.array(
        z.object({
          id: z.number(),
          title: z.string(),
          prompt: z.string(),
          fileName: z.string(),
          mimeType: z.string(),
          url: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.files)
        .orderBy(desc(schema.files.id))
        .limit(args.limit);
      return {
        files: rows.map((r) => ({
          id: r.id,
          title: r.title,
          prompt: r.prompt,
          fileName: r.fileName,
          mimeType: r.mimeType,
          url: r.url,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  }),

  generateFile: defineAction({
    description:
      "Gera um arquivo de verdade (texto, Markdown, PDF, Word .docx, HTML, CSV ou JSON) a partir do pedido da pessoa usando o motor escolhido, salva o arquivo para download, registra na conversa e na lista de arquivos. Se o prompt pedir PDF ou Word, esse formato vence o selecionado.",
    request: z.object({
      conversationId: z.number().int().positive().nullable(),
      prompt: z.string().min(1).max(4000),
      format: z.enum(["txt", "md", "pdf", "docx", "html", "csv", "json"]).default("txt"),
      userName: z.string().max(60).default(""),
      engine: engineSchema,
      messages: z.array(chatMessageSchema).min(1).max(60),
    }),
    response: generateFileResponse,
    async handler(ctx, args): Promise<z.infer<typeof generateFileResponse>> {
      const db = ctx.db<typeof schema>();
      // "Em PDF" / "arquivo Word" no prompt vence o botão de formato.
      const format = detectFormatFromPrompt(
        args.prompt,
        args.format as FileFormatIdServer,
      );
      const fmt = FILE_FORMATS_SERVER[format];
      const label = engineLabel(args.engine);
      const conversationId = await ensureConversation(
        ctx,
        args.conversationId,
        args.prompt,
        "arquivo",
        label,
      );
      await db.insert(schema.messages).values({
        conversationId,
        role: "user",
        content: args.prompt,
        engineLabel: "",
      });

      const system = `${novaSystem("arquivo", args.userName)}\n${fileFormatInstruction(format)}`;
      const fileMessages: ChatMessage[] = [
        ...args.messages.slice(-20),
        {
          role: "user",
          content: `Pedido do arquivo: ${args.prompt}\n\n${fileFormatInstruction(format)}\nLembre: entregue SOMENTE o conteúdo do arquivo.`,
        },
      ];
      // Provedores exigem início com o usuário.
      while (fileMessages.length > 0 && fileMessages[0]?.role !== "user") fileMessages.shift();

      let rawText = "";
      let modelUsed = label;
      let usedFallback = false;
      let fallbackReason = "";
      try {
        const out = await runEngine(
          ctx,
          args.engine,
          system,
          fileMessages,
          outputBudgetForMode("arquivo"),
        );
        rawText = out.text;
        modelUsed =
          args.engine.kind === "api"
            ? `${PROVIDER_LABEL[args.engine.provider]} · ${out.modelUsed}`
            : out.modelUsed;
      } catch (err) {
        const reason =
          err instanceof Error ? err.message : "Erro desconhecido ao chamar a IA conectada.";
        if (args.engine.kind === "api") {
          usedFallback = true;
          fallbackReason = reason;
          try {
            const out = await runEngine(
              ctx,
              { kind: "builtin", model: "flash" },
              system,
              fileMessages,
              outputBudgetForMode("arquivo"),
            );
            rawText = out.text;
            modelUsed = "Nova Flash (motor embutido)";
          } catch {
            rawText = `Arquivo solicitado: ${args.prompt}\n\nNão consegui gerar o conteúdo completo agora. Tente de novo em alguns segundos.`;
            modelUsed = "Nova";
          }
        } else {
          rawText = `Arquivo solicitado: ${args.prompt}\n\nNão consegui gerar o conteúdo completo agora. Tente de novo em alguns segundos.`;
          modelUsed = "Nova";
          fallbackReason = reason;
        }
      }

      const content = cleanFileContent(rawText, format) || rawText.trim() || args.prompt;
      const fileName = `${slugifyFileBase(args.prompt)}.${fmt.ext}`;
      const blobKey = `files/${conversationId}-${Date.now()}-${fileName}`;
      // PDF e Word são binários de verdade, montados no servidor a partir
      // do texto do documento — nunca texto puro com a extensão trocada.
      let blobData: string | Uint8Array = content;
      if (format === "pdf" || format === "docx") {
        const build = format === "pdf" ? buildPdfBytes : buildDocxBytes;
        try {
          blobData = await build(content);
        } catch {
          // Segunda tentativa com o texto já limpo de markdown: se nem
          // assim montar, o erro sobe e a pessoa vê a falha de verdade,
          // em vez de baixar um arquivo falso.
          const plain = content
            .replace(/^#{1,3}\s+/gm, "")
            .replace(/\*\*/g, "");
          blobData = await build(plain);
        }
      }
      await ctx.blobs.put(blobKey, blobData, { contentType: fmt.mime });
      const url = await ctx.blobs.getUrl(blobKey);

      const caption = `Pronto! Gerei o arquivo **${fileName}** (${fmt.label}) a partir do seu pedido: “${args.prompt}”. Toque em **Baixar arquivo** para salvar no seu aparelho. Quer ajustes? Peça uma nova versão — outro formato, mais itens, outro tom…`;
      const inserted = await db
        .insert(schema.messages)
        .values({
          conversationId,
          role: "assistant",
          content: caption,
          engineLabel: modelUsed,
          fileBlobKey: blobKey,
          fileUrl: url,
          fileName,
          fileMimeType: fmt.mime,
        })
        .returning({ id: schema.messages.id });
      await db.insert(schema.files).values({
        title: fileName,
        prompt: args.prompt,
        fileName,
        mimeType: fmt.mime,
        blobKey,
        url,
        conversationId,
      });
      await touchConversation(ctx, conversationId, modelUsed);
      ctx.invalidateQueries();
      return {
        ok: true,
        url,
        fileName,
        mimeType: fmt.mime,
        caption,
        modelUsed,
        usedFallback,
        fallbackReason,
        conversationId,
        messageId: inserted[0]?.id ?? 0,
      };
    },
  }),

  analyzeAttachment: defineAction({
    description:
      "Analisa um arquivo anexado pela pessoa (texto, PDF com texto ou imagem) e responde à pergunta dela sobre ele, usando o motor escolhido; imagem é lida pelo motor de visão embutido da Nova.",
    request: z.object({
      conversationId: z.number().int().positive().nullable(),
      prompt: z.string().max(2000).default(""),
      fileName: z.string().min(1).max(200),
      mimeType: z.string().max(120).default(""),
      kind: z.enum(["text", "pdf", "image"]),
      textContent: z.string().max(90000).optional(),
      dataBase64: z.string().max(12000000).optional(),
      userName: z.string().max(60).default(""),
      engine: engineSchema,
    }),
    response: analyzeAttachmentResponse,
    async handler(ctx, args): Promise<z.infer<typeof analyzeAttachmentResponse>> {
      const db = ctx.db<typeof schema>();
      const question =
        args.prompt.trim() ||
        "Resuma este arquivo, explique do que se trata e destaque os pontos mais importantes.";

      // Conteúdo textual do anexo (extraído aqui para PDF; o cliente já
      // manda o texto pronto para arquivos de texto).
      let fileText = "";
      if (args.kind === "text") {
        fileText = (args.textContent ?? "").trim();
        if (!fileText) throw new Error("Não consegui ler o texto deste arquivo. Tente um arquivo de texto, PDF ou imagem.");
      } else if (args.kind === "pdf") {
        if (!args.dataBase64) throw new Error("O PDF chegou vazio. Tente anexar de novo.");
        fileText = extractPdfTextFromBase64(args.dataBase64);
        if (fileText.length < 40) {
          throw new Error(
            "Não consegui extrair texto deste PDF — ele pode ser um PDF escaneado (imagem). Envie as páginas como imagem (foto/print) ou cole o texto na conversa que eu analiso.",
          );
        }
      }

      const label = engineLabel(args.engine);
      const conversationId = await ensureConversation(
        ctx,
        args.conversationId,
        `${question} (arquivo: ${args.fileName})`,
        "chat",
        label,
      );
      await db.insert(schema.messages).values({
        conversationId,
        role: "user",
        content: `${question}\n\n📎 Arquivo anexado: ${args.fileName}`,
        engineLabel: "",
      });
      await rememberFromText(ctx, question);
      const memorySuffix = await loadMemoriesText(ctx);

      let text = "";
      let modelUsed = label;
      let usedFallback = false;
      let fallbackReason = "";

      if (args.kind === "image") {
        // Visão: o motor embutido lê a imagem de verdade. As chamadas de
        // texto dos provedores conectados não carregam imagem nesta
        // versão, então a análise visual é sempre da Nova — e o selo da
        // resposta diz isso.
        if (!args.dataBase64) throw new Error("A imagem chegou vazia. Tente anexar de novo.");
        const mime = args.mimeType === "image/png" ? "image/png" : "image/jpeg";
        const out = await ctx.inference.complete(
          `A pessoa anexou a imagem "${args.fileName}" e perguntou: ${question}\n\nDescreva e analise a imagem respondendo à pergunta, em português brasileiro.`,
          {
            system:
              "Você é a Nova analisando uma imagem anexada pela pessoa. Seja precisa sobre o que aparece de verdade na imagem; se algo não estiver visível, diga isso em vez de inventar." +
              memorySuffix,
            images: [{ dataBase64: args.dataBase64, mimeType: mime, filename: args.fileName }],
            schema: z.object({ reply: z.string() }),
          },
        );
        text = out.reply.trim();
        modelUsed = "Nova Visão (motor embutido)";
        if (args.engine.kind === "api") {
          usedFallback = true;
          fallbackReason =
            "a análise de imagem usa o motor de visão embutido da Nova nesta versão";
        }
      } else {
        const clipped =
          fileText.length > 60000
            ? `${fileText.slice(0, 60000)}\n\n[…o arquivo é maior que o trecho analisado; a análise cobre o começo dele…]`
            : fileText;
        const system =
          "Você é a Nova analisando um arquivo que a pessoa anexou. Responda à pergunta usando SOMENTE o conteúdo do arquivo; se a resposta não estiver nele, diga isso claramente. Responda em português brasileiro, com markdown leve." +
          memorySuffix;
        const msgs: ChatMessage[] = [
          {
            role: "user",
            content: `Arquivo anexado: ${args.fileName}\n\n----- CONTEÚDO DO ARQUIVO -----\n${clipped}\n----- FIM DO ARQUIVO -----\n\nPergunta da pessoa: ${question}`,
          },
        ];
        try {
          const out = await runEngine(ctx, args.engine, system, msgs, 4096);
          text = out.text;
          modelUsed =
            args.engine.kind === "api"
              ? `${PROVIDER_LABEL[args.engine.provider]} · ${out.modelUsed}`
              : out.modelUsed;
        } catch (err) {
          const reason =
            err instanceof Error ? err.message : "Erro desconhecido ao chamar a IA conectada.";
          if (args.engine.kind === "api") {
            usedFallback = true;
            fallbackReason = reason;
            const out = await runEngine(
              ctx,
              { kind: "builtin", model: "flash" },
              system,
              msgs,
              4096,
            );
            text = out.text;
            modelUsed = "Nova Flash (motor embutido)";
          } else {
            throw err;
          }
        }
      }

      const inserted = await db
        .insert(schema.messages)
        .values({ conversationId, role: "assistant", content: text, engineLabel: modelUsed })
        .returning({ id: schema.messages.id });
      await touchConversation(ctx, conversationId, modelUsed);
      ctx.invalidateQueries();
      return {
        ok: true,
        text,
        engineLabel: modelUsed,
        usedFallback,
        fallbackReason,
        conversationId,
        messageId: inserted[0]?.id ?? 0,
      };
    },
  }),

  compareReplies: defineAction({
    description:
      "Manda a mesma pergunta para dois motores (modelos da Nova e/ou IAs conectadas) e devolve as duas respostas lado a lado, salvando a comparação na conversa.",
    request: z.object({
      conversationId: z.number().int().positive().nullable(),
      question: z.string().min(1).max(4000),
      userName: z.string().max(60).default(""),
      engineA: engineSchema,
      engineB: engineSchema,
    }),
    response: compareRepliesResponse,
    async handler(ctx, args): Promise<z.infer<typeof compareRepliesResponse>> {
      const db = ctx.db<typeof schema>();
      const system =
        novaSystem("chat", args.userName) + (await loadMemoriesText(ctx));
      const msgs: ChatMessage[] = [{ role: "user", content: args.question }];
      const run = async (
        engine: Engine,
      ): Promise<{ label: string; text: string; error: string }> => {
        const base = engineLabel(engine);
        try {
          const out = await runEngine(ctx, engine, system, msgs, 4096);
          return {
            label:
              engine.kind === "api"
                ? `${PROVIDER_LABEL[engine.provider]} · ${out.modelUsed}`
                : out.modelUsed,
            text: out.text,
            error: "",
          };
        } catch (err) {
          return {
            label: base,
            text: "",
            error:
              err instanceof Error
                ? err.message
                : "Este motor não respondeu nesta tentativa.",
          };
        }
      };
      const [a, b] = await Promise.all([run(args.engineA), run(args.engineB)]);

      let conversationId: number | null = null;
      let messageId: number | null = null;
      if (a.text || b.text) {
        conversationId = await ensureConversation(
          ctx,
          args.conversationId,
          args.question,
          "chat",
          "Comparação de IAs",
        );
        await db.insert(schema.messages).values({
          conversationId,
          role: "user",
          content: args.question,
          engineLabel: "",
        });
        const part = (r: { label: string; text: string; error: string }) =>
          `### ${r.label}\n\n${r.text || `⚠️ Não respondeu desta vez: ${r.error}`}`;
        const inserted = await db
          .insert(schema.messages)
          .values({
            conversationId,
            role: "assistant",
            content: `**Comparação de IAs** — a mesma pergunta para os dois motores:\n\n${part(a)}\n\n---\n\n${part(b)}`,
            engineLabel: "Comparação de IAs",
          })
          .returning({ id: schema.messages.id });
        messageId = inserted[0]?.id ?? null;
        await touchConversation(ctx, conversationId, "Comparação de IAs");
        ctx.invalidateQueries();
      }
      return { a, b, conversationId, messageId };
    },
  }),

  editImage: defineAction({
    description:
      "Cria uma nova versão de uma imagem já gerada pela Nova a partir de um ajuste pedido pela pessoa (mudar cores, estilo, adicionar algo), salva na galeria e registra na conversa.",
    request: z.object({
      conversationId: z.number().int().positive().nullable(),
      originalPrompt: z.string().min(1).max(1000),
      instruction: z.string().min(1).max(500),
    }),
    response: generateImageResponse,
    async handler(ctx, args): Promise<z.infer<typeof generateImageResponse>> {
      const db = ctx.db<typeof schema>();
      const conversationId = await ensureConversation(
        ctx,
        args.conversationId,
        `Editar imagem: ${args.instruction}`,
        "imagem",
        "Nova Imagem",
      );
      await db.insert(schema.messages).values({
        conversationId,
        role: "user",
        content: `Edita a imagem: ${args.instruction}`,
        engineLabel: "",
      });
      const media = await ctx.tool.generate_media(
        `Ilustração digital de alta qualidade, rica em detalhes, cores quentes e composição caprichada, sem nenhum texto, letra ou marca d'água, a menos que o ajuste peça texto explicitamente. Nova versão desta imagem: ${args.originalPrompt}. Ajuste aplicado nesta versão: ${args.instruction}. Mantenha a ideia central e os elementos principais da imagem original, mudando o que o ajuste pede.`,
        { orientation: "square" },
      );
      const caption = `Pronto! Criei uma nova versão da imagem com o ajuste: “${args.instruction}”. Ela também ficou salva na galeria. Quer outro ajuste nesta versão? Toque em Editar imagem de novo.`;
      const inserted = await db
        .insert(schema.messages)
        .values({
          conversationId,
          role: "assistant",
          content: caption,
          engineLabel: "Nova Imagem",
          imageBlobKey: media.blobKey,
          imageUrl: media.url,
        })
        .returning({ id: schema.messages.id });
      await db.insert(schema.gallery).values({
        prompt: `${args.originalPrompt} — edição: ${args.instruction}`.slice(0, 1000),
        blobKey: media.blobKey,
        url: media.url,
        conversationId,
      });
      await touchConversation(ctx, conversationId, "Nova Imagem");
      ctx.invalidateQueries();
      return {
        ok: true,
        url: media.url,
        caption,
        conversationId,
        messageId: inserted[0]?.id ?? 0,
      };
    },
  }),

  listMemories: defineAction({
    description: "Lista tudo o que a Nova lembra da pessoa, do mais antigo para o mais novo.",
    request: z.object({}),
    response: z.object({
      memories: z.array(
        z.object({ id: z.number(), content: z.string(), createdAt: z.string() }),
      ),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.memories)
        .orderBy(asc(schema.memories.id))
        .limit(200);
      return {
        memories: rows.map((r) => ({
          id: r.id,
          content: r.content,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  }),

  addMemory: defineAction({
    description: "Guarda uma lembrança nova na memória da Nova, a pedido da pessoa.",
    request: z.object({ content: z.string().min(1).max(300) }),
    response: z.object({ ok: z.literal(true), id: z.number() }),
    async handler(ctx, args): Promise<{ ok: true; id: number }> {
      const db = ctx.db<typeof schema>();
      const inserted = await db
        .insert(schema.memories)
        .values({ content: args.content.trim() })
        .returning({ id: schema.memories.id });
      ctx.invalidateQueries();
      return { ok: true, id: inserted[0]?.id ?? 0 };
    },
  }),

  deleteMemory: defineAction({
    description: "Apaga uma lembrança específica da memória da Nova.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<z.infer<typeof deleteOkResponse>> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.memories).where(eq(schema.memories.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  clearMemories: defineAction({
    description: "Apaga tudo o que a Nova lembra da pessoa.",
    request: z.object({}),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx): Promise<z.infer<typeof deleteOkResponse>> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.memories);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  publishProject: defineAction({
    description:
      "Publica um projeto (HTML) dentro da Nova e devolve um código curto: quem usa a Nova abre o projeto em Projetos publicados com esse código.",
    request: z.object({
      title: z.string().min(1).max(120),
      html: z.string().min(20).max(400000),
    }),
    response: z.object({ ok: z.literal(true), code: z.string(), title: z.string() }),
    async handler(ctx, args): Promise<{ ok: true; code: string; title: string }> {
      const db = ctx.db<typeof schema>();
      const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
      let code = "";
      for (let attempt = 0; attempt < 8; attempt++) {
        code = Array.from({ length: 6 }, () =>
          alphabet.charAt(Math.floor(Math.random() * alphabet.length)),
        ).join("");
        const existing = await db
          .select({ id: schema.publications.id })
          .from(schema.publications)
          .where(eq(schema.publications.code, code))
          .limit(1);
        if (existing.length === 0) break;
        code = "";
      }
      if (!code) throw new Error("Não consegui gerar um código para publicar agora. Tente de novo.");
      await db.insert(schema.publications).values({
        code,
        title: args.title.trim() || "Site da Nova",
        html: args.html,
      });
      ctx.invalidateQueries();
      return { ok: true, code, title: args.title.trim() || "Site da Nova" };
    },
  }),

  listPublications: defineAction({
    description: "Lista os projetos publicados dentro da Nova, do mais recente para o mais antigo.",
    request: z.object({ limit: z.number().int().positive().max(100).default(50) }),
    response: z.object({
      publications: z.array(
        z.object({
          id: z.number(),
          code: z.string(),
          title: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({
          id: schema.publications.id,
          code: schema.publications.code,
          title: schema.publications.title,
          createdAt: schema.publications.createdAt,
        })
        .from(schema.publications)
        .orderBy(desc(schema.publications.id))
        .limit(args.limit);
      return {
        publications: rows.map((r) => ({
          id: r.id,
          code: r.code,
          title: r.title,
          createdAt: r.createdAt.toISOString(),
        })),
      };
    },
  }),

  getPublication: defineAction({
    description: "Abre um projeto publicado dentro da Nova a partir do código dele.",
    request: z.object({ code: z.string().min(4).max(12) }),
    response: z.object({
      ok: z.boolean(),
      title: z.string(),
      html: z.string(),
      createdAt: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.publications)
        .where(eq(schema.publications.code, args.code.trim().toUpperCase()))
        .limit(1);
      const row = rows[0];
      if (!row) {
        throw new Error("Não achei nenhum projeto publicado com esse código. Confira o código e tente de novo.");
      }
      return {
        ok: true,
        title: row.title,
        html: row.html,
        createdAt: row.createdAt.toISOString(),
      };
    },
  }),
} satisfies ActionsModule;

const deleteOkResponse = z.object({ ok: z.literal(true) });
