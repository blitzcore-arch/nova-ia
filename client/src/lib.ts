// Shared client state for Nova: providers, settings, API connections.
// API connections are saved in this browser's localStorage (the user asked
// for them to stay saved between visits) and are sent per request to the
// artifact's own server action, which forwards them to the chosen provider.
// They are never persisted server-side or embedded in code.

export type ProviderId =
  | "openai"
  | "anthropic"
  | "google"
  | "xai"
  | "openrouter"
  | "custom";

export interface ProviderInfo {
  label: string;
  short: string;
  base: string;
  model: string;
  keyUrl: string;
  keyHint: string;
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  openai: {
    label: "OpenAI (GPT)",
    short: "GPT",
    base: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    keyUrl: "https://platform.openai.com/api-keys",
    keyHint: "sk-…",
  },
  anthropic: {
    label: "Anthropic (Claude)",
    short: "Claude",
    base: "https://api.anthropic.com/v1",
    model: "claude-sonnet-4-5",
    keyUrl: "https://console.anthropic.com/settings/keys",
    keyHint: "sk-ant-…",
  },
  google: {
    label: "Google (Gemini)",
    short: "Gemini",
    base: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-3.8-flash",
    keyUrl: "https://aistudio.google.com/apikey",
    keyHint: "AIza…",
  },
  xai: {
    label: "xAI (Grok)",
    short: "Grok",
    base: "https://api.x.ai/v1",
    model: "grok-2-latest",
    keyUrl: "https://console.x.ai",
    keyHint: "xai-…",
  },
  openrouter: {
    label: "OpenRouter",
    short: "OpenRouter",
    base: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4o-mini",
    keyUrl: "https://openrouter.ai/keys",
    keyHint: "sk-or-…",
  },
  custom: {
    label: "Personalizado (compatível com OpenAI)",
    short: "Personalizada",
    base: "",
    model: "",
    keyUrl: "",
    keyHint: "a chave do seu provedor",
  },
};

export type BuiltinModel = "flash" | "pro" | "criativa";

export const BUILTIN_MODELS: Record<BuiltinModel, { label: string; desc: string }> = {
  flash: { label: "Nova Flash", desc: "rápida" },
  pro: { label: "Nova Pro", desc: "profunda" },
  criativa: { label: "Nova Criativa", desc: "ideias" },
};

export type ModeId = "chat" | "codigo" | "imagem" | "video" | "automacao" | "arquivo";

export const MODES: Array<{ id: ModeId; label: string; hint: string }> = [
  { id: "chat", label: "Conversar", hint: "Pergunte qualquer coisa" },
  { id: "codigo", label: "Programar", hint: "Código pronto e sites com prévia ao vivo" },
  { id: "imagem", label: "Criar imagem", hint: "Descreva a imagem e a Nova gera" },
  { id: "video", label: "Criar vídeo", hint: "Roteiros e prompts de vídeo" },
  { id: "automacao", label: "Automatizar", hint: "Fluxos e tarefas passo a passo" },
  { id: "arquivo", label: "Gerar arquivo", hint: "Descreva o arquivo e baixe pronto: PDF, Word, texto, planilha, HTML, JSON e mais" },
];

export type FileFormatId = "txt" | "md" | "pdf" | "docx" | "html" | "csv" | "json";

export interface FileFormatInfo {
  id: FileFormatId;
  label: string;
  ext: string;
  mime: string;
  hint: string;
}

export const FILE_FORMATS: Record<FileFormatId, FileFormatInfo> = {
  txt: { id: "txt", label: "Texto (.txt)", ext: "txt", mime: "text/plain;charset=utf-8", hint: "Texto simples, pronto para abrir em qualquer aparelho" },
  md: { id: "md", label: "Markdown (.md)", ext: "md", mime: "text/markdown;charset=utf-8", hint: "Documento formatado com títulos e listas" },
  pdf: { id: "pdf", label: "PDF (.pdf)", ext: "pdf", mime: "application/pdf", hint: "Documento PDF de verdade, pronto para ler, imprimir e compartilhar" },
  docx: { id: "docx", label: "Word (.docx)", ext: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", hint: "Documento do Word de verdade, editável no Word e no Google Docs" },
  html: { id: "html", label: "Página HTML (.html)", ext: "html", mime: "text/html;charset=utf-8", hint: "Página web completa, abre no navegador" },
  csv: { id: "csv", label: "Planilha CSV (.csv)", ext: "csv", mime: "text/csv;charset=utf-8", hint: "Tabela que abre no Excel e no Google Planilhas" },
  json: { id: "json", label: "JSON (.json)", ext: "json", mime: "application/json;charset=utf-8", hint: "Dados estruturados para programar" },
};

export const FILE_FORMAT_LIST: FileFormatInfo[] = [
  FILE_FORMATS.txt,
  FILE_FORMATS.md,
  FILE_FORMATS.pdf,
  FILE_FORMATS.docx,
  FILE_FORMATS.html,
  FILE_FORMATS.csv,
  FILE_FORMATS.json,
];

/** Detecta o formato pedido no próprio texto ("…em PDF", "arquivo Word",
 *  "….docx") para o modo Gerar arquivo honrar o que a pessoa escreveu,
 *  mesmo que outro formato esteja selecionado nos botões. */
export function detectFileFormatFromPrompt(text: string): FileFormatId | null {
  const t = ` ${text.toLowerCase()} `;
  if (/\.pdf\b/.test(t) || /\bpdf\b/.test(t)) return "pdf";
  if (/\.docx\b/.test(t) || /\bdocx\b/.test(t) || /\bword\b/.test(t)) return "docx";
  if (/\.csv\b/.test(t) || /\bcsv\b/.test(t)) return "csv";
  if (/\.json\b/.test(t) || /\bjson\b/.test(t)) return "json";
  if (/\.html\b/.test(t) || /\bhtml\b/.test(t)) return "html";
  if (/\.md\b/.test(t) || /\bmarkdown\b/.test(t)) return "md";
  if (/\.txt\b/.test(t) || /\btxt\b/.test(t)) return "txt";
  return null;
}

/** Modelos cujo nome indica um provedor de VÍDEO (Veo, Sora, Kling…).
 *  Serve para a Nova avisar, no modo vídeo e nas Configurações, que existe
 *  uma conexão que parece ser de vídeo — a geração de vídeo de verdade por
 *  essas conexões ainda não está ligada, então o modo vídeo segue como
 *  prévia (roteiro, storyboard e prompt) e a interface diz isso. */
export function looksLikeVideoModel(model: string): boolean {
  return /veo|sora|kling|luma|runway|pika|hailuo|minimax|wan[- ]?video|seedance/i.test(
    model || "",
  );
}

/* ------------------------------------------------------------- settings */

export interface Settings {
  theme: "claro" | "escuro" | "sistema";
  fontScale: number; // 0.9 – 1.15
  mascotAnim: boolean;
  userName: string;
  enterToSend: boolean;
  showSuggestions: boolean;
  voiceRead: boolean;
  voiceRate: number; // 0.7 – 1.4
  defaultEngine: string; // "builtin:flash" | "conn:<id>"
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "sistema",
  fontScale: 1,
  mascotAnim: true,
  userName: "",
  enterToSend: true,
  showSuggestions: true,
  voiceRead: false,
  voiceRate: 1,
  defaultEngine: "builtin:flash",
};

const SETTINGS_KEY = "nova-settings-v2";

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<Settings>) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // armazenamento indisponível: as preferências valem só nesta sessão
  }
}

export function resolveTheme(theme: Settings["theme"]): "light" | "dark" {
  if (theme === "claro") return "light";
  if (theme === "escuro") return "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

/* ---------------------------------------------------------- connections */

export interface Connection {
  id: string;
  provider: ProviderId;
  key: string;
  model: string;
  baseUrl: string;
  status: "ok" | "error" | "untested";
  lastMessage: string;
  /** Liga/desliga: uma conexão desligada continua salva, mas some do chat. */
  enabled: boolean;
}

const CONNECTIONS_KEY = "nova-connections-v3";
const LEGACY_CONNECTIONS_KEY = "nova-connections-v2"; // vivia em sessionStorage

function normalizeConnections(parsed: unknown): Connection[] {
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter(
      (c): c is Connection =>
        !!c &&
        typeof c === "object" &&
        typeof (c as Connection).id === "string" &&
        typeof (c as Connection).key === "string",
    )
    .map((c) => ({ ...c, enabled: c.enabled !== false }));
}

export function loadConnections(): Connection[] {
  try {
    const raw = localStorage.getItem(CONNECTIONS_KEY);
    if (raw) return normalizeConnections(JSON.parse(raw));
    // Migração única: conexões da versão antiga ficavam só na sessão da aba.
    const legacy = sessionStorage.getItem(LEGACY_CONNECTIONS_KEY);
    if (legacy) {
      const migrated = normalizeConnections(JSON.parse(legacy));
      if (migrated.length > 0) {
        try {
          localStorage.setItem(CONNECTIONS_KEY, JSON.stringify(migrated));
        } catch {
          // sem espaço/armazenamento: a migração vale só em memória
        }
        return migrated;
      }
    }
    return [];
  } catch {
    return [];
  }
}

export function saveConnections(list: Connection[]): void {
  try {
    localStorage.setItem(CONNECTIONS_KEY, JSON.stringify(list));
  } catch {
    // armazenamento indisponível: conexões valem só em memória
  }
}

export function connectionLabel(c: Connection): string {
  const model = c.model || PROVIDERS[c.provider].model || "modelo padrão";
  return `${PROVIDERS[c.provider].label} · ${model}`;
}

export function connectionShort(c: Connection): string {
  const model = c.model || PROVIDERS[c.provider].model || "modelo padrão";
  return `${PROVIDERS[c.provider].short} · ${model}`;
}

/* --------------------------------------------------------- key cleaning */

/** Extracts just the API key token from pasted text and strips anything the
 *  network layer would reject (spaces, quotes, invisible/non-ASCII chars). */
export function cleanApiKey(raw: string): string {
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

export function detectProvider(key: string): ProviderId | null {
  const k = key.trim();
  if (/^AIza/.test(k)) return "google";
  if (/^sk-ant-/.test(k)) return "anthropic";
  if (/^sk-or-/.test(k)) return "openrouter";
  if (/^xai-/.test(k)) return "xai";
  if (/^sk-/.test(k)) return "openai";
  return null;
}

export function cleanModelName(provider: ProviderId, raw: string): string {
  let m = (raw ?? "").replace(/\uFEFF/g, "").trim();
  if (m.startsWith("models/")) m = m.slice("models/".length);
  m = m
    .replace(/[\s\u00A0\u200B-\u200D\uFEFF]+/g, "")
    .replace(/[^\x21-\x7E]/g, "")
    .replace(/^["'`]+|["'`]+$/g, "");
  if (
    provider === "google" &&
    (m.startsWith("gemini-2.0") || m.startsWith("gemini-1.5"))
  ) {
    m = "gemini-3.8-flash";
  }
  return m;
}

/* ----------------------------------------------------------- clipboard */

/** Copia texto para a área de transferência e diz se funcionou de verdade.
 *  Primeiro tenta a Clipboard API moderna; se ela estiver ausente ou for
 *  bloqueada (comum dentro de webview/iframe sem permissão de clipboard),
 *  cai para a técnica clássica do textarea temporário + execCommand("copy"),
 *  que funciona a partir do gesto do clique. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // API moderna bloqueada neste contexto: tenta o caminho clássico abaixo.
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "0";
    ta.style.left = "0";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------- speech */

export function speakText(text: string, rate: number): void {
  try {
    const synth = window.speechSynthesis;
    if (!synth) return;
    synth.cancel();
    const plain = text
      .replace(/```[\s\S]*?```/g, " bloco de código ")
      .replace(/[#>*_`]/g, "")
      .slice(0, 900);
    const utter = new SpeechSynthesisUtterance(plain);
    utter.lang = "pt-BR";
    utter.rate = rate;
    const voices = synth.getVoices();
    const pt = voices.find((v) => v.lang.toLowerCase().startsWith("pt"));
    if (pt) utter.voice = pt;
    synth.speak(utter);
  } catch {
    // voz indisponível neste navegador
  }
}

export function stopSpeaking(): void {
  try {
    window.speechSynthesis?.cancel();
  } catch {
    // sem síntese de voz
  }
}
