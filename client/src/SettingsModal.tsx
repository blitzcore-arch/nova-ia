import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import { api } from "./api";
import type { Actions } from "../../server/src/actions";
import {
BUILTIN_MODELS,
PROVIDERS,
cleanApiKey,
cleanModelName,
connectionLabel,
detectProvider,
looksLikeVideoModel,
speakText,
type BuiltinModel,
type Connection,
type ProviderId,
type Settings,
} from "./lib";

const FIELDS = actionFields<typeof Actions>();

export type SettingsTab = "geral" | "aparencia" | "voz" | "api" | "dados";

const TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: "geral", label: "Geral" },
  { id: "aparencia", label: "Aparência" },
  { id: "voz", label: "Voz e áudio" },
  { id: "api", label: "Chave de API" },
  { id: "dados", label: "Seus dados" },
];

function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${
        checked ? "bg-[var(--accent)]" : "bg-[var(--border)]"
      }`}
      style={{ minHeight: 28 }}
    >
      <span
        className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${
          checked ? "left-[22px]" : "left-0.5"
        }`}
      />
    </button>
  );
}

function Row({
  title,
  desc,
  children,
}: {
  title: string;
  desc?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] py-4 last:border-0">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-[var(--text)]">{title}</p>
        {desc && <p className="mt-0.5 text-[13px] text-[var(--dim)]">{desc}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function SettingsModal({
  open,
  initialTab,
  onClose,
  settings,
  onSettings,
  connections,
  onConnections,
  activeEngineKey,
  onSelectEngine,
  onNewConversation,
  onExportConversation,
  conversationCount,
  notify,
}: {
  open: boolean;
  initialTab: SettingsTab;
  onClose: () => void;
  settings: Settings;
  onSettings: (next: Settings) => void;
  connections: Connection[];
  onConnections: (next: Connection[]) => void;
  activeEngineKey: string;
  onSelectEngine: (key: string) => void;
  onNewConversation: () => void;
  onExportConversation: () => void;
  conversationCount: number;
  notify: (msg: string, kind?: "ok" | "warn" | "error") => void;
}) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);

  // ---- API form state
  const [provider, setProvider] = useState<ProviderId>("google");
  const [key, setKey] = useState("");
  const [model, setModel] = useState(PROVIDERS.google.model);
  const [baseUrl, setBaseUrl] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [testState, setTestState] = useState<{
    state: "idle" | "ok" | "error";
    message: string;
    modelUsed: string;
    stamp: string;
  }>({ state: "idle", message: "", modelUsed: "", stamp: "" });
  const [confirmClear, setConfirmClear] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const formTopRef = useRef<HTMLDivElement>(null);

  const formStamp = `${provider}|${key}|${model}|${baseUrl}`;
  const testIsCurrent = testState.state === "ok" && testState.stamp === formStamp;

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setConfirmClear(false);
      setConfirmRemoveId(null);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const testMutation = useMutation({
    mutationFn: async (input: {
      provider: ProviderId;
      apiKey: string;
      model: string;
      baseUrl?: string;
    }) => await api.testConnection(input),
    onError: (err) => {
      setTestState({
        state: "error",
        message:
          err instanceof Error
            ? err.message
            : "Não consegui testar agora. Tente de novo.",
        modelUsed: "",
        stamp: formStamp,
      });
    },
  });

  const clearMutation = useMutation({
    mutationFn: async () => await api.clearAllData({}),
    onSuccess: () => {
      notify("Todas as conversas e imagens foram apagadas.", "ok");
      setConfirmClear(false);
    },
    onError: (err) =>
      notify(
        err instanceof Error ? err.message : "Não consegui apagar agora.",
        "error",
      ),
  });

  /* ---------------------------------------------------- memória da Nova */
  const queryClient = useQueryClient();
  const [newMemory, setNewMemory] = useState("");
  const [confirmClearMemories, setConfirmClearMemories] = useState(false);
  const memoriesQuery = useQuery({
    queryKey: ["memories"],
    queryFn: () => api.listMemories({}),
    enabled: open && tab === "dados",
  });
  const refreshMemories = () =>
    void queryClient.invalidateQueries({ queryKey: ["memories"] });
  const addMemoryMutation = useMutation({
    mutationFn: async (content: string) => await api.addMemory({ content }),
    onSuccess: () => {
      setNewMemory("");
      refreshMemories();
      notify("Guardei na minha memória.", "ok");
    },
    onError: (err) =>
      notify(err instanceof Error ? err.message : "Não consegui guardar agora.", "error"),
  });
  const deleteMemoryMutation = useMutation({
    mutationFn: async (id: number) => await api.deleteMemory({ id }),
    onSuccess: () => refreshMemories(),
    onError: (err) =>
      notify(err instanceof Error ? err.message : "Não consegui apagar agora.", "error"),
  });
  const clearMemoriesMutation = useMutation({
    mutationFn: async () => await api.clearMemories({}),
    onSuccess: () => {
      setConfirmClearMemories(false);
      refreshMemories();
      notify("Apaguei tudo da minha memória.", "ok");
    },
    onError: (err) =>
      notify(err instanceof Error ? err.message : "Não consegui apagar agora.", "error"),
  });

  /* ------------------------------------------------- instalar como app */
  const [installPrompt, setInstallPrompt] = useState<{
    prompt: () => Promise<void>;
  } | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  useEffect(() => {
    if (!open) return;
    try {
      setIsInstalled(
        window.matchMedia("(display-mode: standalone)").matches ||
          (window.navigator as unknown as { standalone?: boolean }).standalone === true,
      );
    } catch {
      setIsInstalled(false);
    }
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(
        e as unknown as { prompt: () => Promise<void> },
      );
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, [open ]);

  if (!open) return null;

  const set = (patch: Partial<Settings>) => onSettings({ ...settings, ...patch });

  const handleKeyChange = (raw: string) => {
    const cleaned = cleanApiKey(raw);
    const value = cleaned.length >= 8 ? cleaned : raw;
    setKey(value);
    const detected = detectProvider(cleaned);
    if (detected && detected !== provider) {
      setProvider(detected);
      setModel(PROVIDERS[detected].model);
      if (detected === "custom") setBaseUrl("");
      notify(
        `Detectei pelo formato da chave: ${PROVIDERS[detected].label}. Já selecionei o provedor e um modelo — é só testar.`,
        "ok",
      );
    }
  };

  const runTest = async (
    input: { provider: ProviderId; apiKey: string; model: string; baseUrl?: string },
    stamp: string,
  ) => {
    const result = await testMutation.mutateAsync(input).catch(() => null);
    if (!result) return null;
    setTestState({
      state: result.ok ? "ok" : "error",
      message: result.message,
      modelUsed: result.modelUsed,
      stamp,
    });
    return result;
  };

  const handleTestForm = async () => {
    if (!key.trim()) {
      setTestState({
        state: "error",
        message: "Cole a sua chave de API primeiro.",
        modelUsed: "",
        stamp: formStamp,
      });
      return;
    }
    await runTest(
      {
        provider,
        apiKey: key,
        model: cleanModelName(provider, model),
        baseUrl: provider === "custom" ? baseUrl : undefined,
      },
      formStamp,
    );
  };

  const upsertConnection = (
    status: Connection["status"],
    message: string,
    finalModel: string,
  ): Connection => {
    const cleanedModel = cleanModelName(provider, finalModel) || finalModel;
    const base = provider === "custom" ? baseUrl : "";
    // Editando uma conexão existente: atualiza ela no lugar, mantendo o
    // liga/desliga. Sem edição: a mesma chave do mesmo provedor atualiza a
    // conexão dela em vez de duplicar; chave diferente vira conexão nova.
    const editing = editingId
      ? connections.find((c) => c.id === editingId)
      : undefined;
    const sameKey = editing
      ? undefined
      : connections.find(
          (c) =>
            c.provider === provider &&
            c.key === key &&
            (c.baseUrl || "") === base,
        );
    const target = editing ?? sameKey;
    const conn: Connection = target
      ? {
          ...target,
          provider,
          key,
          model: cleanedModel,
          baseUrl: base,
          status,
          lastMessage: message,
          // "Salvar e usar no chat" sempre deixa a conexão ligada.
          enabled: true,
        }
      : {
          id: `c${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`,
          provider,
          key,
          model: cleanedModel,
          baseUrl: base,
          status,
          lastMessage: message,
          enabled: true,
        };
    onConnections(
      target
        ? connections.map((c) => (c.id === conn.id ? conn : c))
        : [...connections, conn],
    );
    return conn;
  };

  const handleSaveAndUse = async () => {
    if (!key.trim()) {
      setTestState({
        state: "error",
        message: "Cole a sua chave de API primeiro.",
        modelUsed: "",
        stamp: formStamp,
      });
      return;
    }
    let status: Connection["status"] = "untested";
    let message = "Salva, ainda não testada.";
    let finalModel = cleanModelName(provider, model) || PROVIDERS[provider].model;
    if (testIsCurrent) {
      status = "ok";
      message = testState.message;
      if (testState.modelUsed) finalModel = testState.modelUsed;
    } else {
      const result = await runTest(
        {
          provider,
          apiKey: key,
          model: finalModel,
          baseUrl: provider === "custom" ? baseUrl : undefined,
        },
        formStamp,
      );
      if (result) {
        status = result.ok ? "ok" : "error";
        message = result.message;
        if (result.ok && result.modelUsed) finalModel = result.modelUsed;
      }
    }
    if (finalModel !== model) setModel(finalModel);
    const conn = upsertConnection(status, message, finalModel);
    setEditingId(conn.id);
    onSelectEngine(`conn:${conn.id}`);
    set({ defaultEngine: `conn:${conn.id}` });
    notify(
      status === "ok"
        ? `${connectionLabel(conn)} está respondendo no chat agora.`
        : `${connectionLabel(conn)} foi salva e selecionada, mas o teste falhou: ${message}`,
      status === "ok" ? "ok" : "warn",
    );
  };

  const handleTestConnection = async (c: Connection) => {
    const result = await testMutation
      .mutateAsync({
        provider: c.provider,
        apiKey: c.key,
        model: c.model,
        baseUrl: c.provider === "custom" ? c.baseUrl : undefined,
      })
      .catch(() => null);
    if (!result) {
      notify("Não consegui testar a conexão agora. Tente de novo.", "error");
      return;
    }
    onConnections(
      connections.map((x) =>
        x.id === c.id
          ? {
              ...x,
              status: result.ok ? "ok" : "error",
              lastMessage: result.message,
              model: result.modelUsed || x.model,
            }
          : x,
      ),
    );
    notify(result.message, result.ok ? "ok" : "error");
  };

  const removeConnection = (c: Connection) => {
    const next = connections.filter((x) => x.id !== c.id);
    onConnections(next);
    setConfirmRemoveId(null);
    if (editingId === c.id) setEditingId(null);
    if (activeEngineKey === `conn:${c.id}`) onSelectEngine("builtin:flash");
    if (settings.defaultEngine === `conn:${c.id}`)
      set({ defaultEngine: "builtin:flash" });
    notify(`${connectionLabel(c)} apagada das suas IAs salvas.`, "ok");
  };

  const toggleConnection = (c: Connection, enabled: boolean) => {
    onConnections(
      connections.map((x) => (x.id === c.id ? { ...x, enabled } : x)),
    );
    if (!enabled) {
      if (activeEngineKey === `conn:${c.id}`) onSelectEngine("builtin:flash");
      if (settings.defaultEngine === `conn:${c.id}`)
        set({ defaultEngine: "builtin:flash" });
      notify(
        `${connectionLabel(c)} desligada. Ela continua salva, mas some do seletor do chat.`,
        "ok",
      );
    } else {
      notify(`${connectionLabel(c)} ligada e disponível no chat.`, "ok");
    }
  };

  const loadIntoForm = (c: Connection) => {
    setEditingId(c.id);
    setProvider(c.provider);
    setKey(c.key);
    setModel(c.model);
    setBaseUrl(c.baseUrl || "");
    setTestState({
      state: c.status === "ok" ? "ok" : c.status === "error" ? "error" : "idle",
      message: c.lastMessage,
      modelUsed: c.model,
      stamp: `${c.provider}|${c.key}|${c.model}|${c.baseUrl || ""}`,
    });
    formTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setProvider("google");
    setKey("");
    setModel(PROVIDERS.google.model);
    setBaseUrl("");
    setShowKey(false);
    setTestState({ state: "idle", message: "", modelUsed: "", stamp: "" });
  };

  const providerInfo = PROVIDERS[provider];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Configurações"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl bg-[var(--surface)] shadow-2xl sm:rounded-3xl">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4">
          <h2 className="font-display text-xl font-bold text-[var(--text)]">
            Configurações
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar configurações"
            className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          <nav
            aria-label="Seções das configurações"
            className="flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--border)] px-3 py-2 sm:w-48 sm:flex-col sm:border-b-0 sm:border-r sm:py-4"
          >
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                aria-current={tab === t.id ? "page" : undefined}
                className={`whitespace-nowrap rounded-xl px-3 py-2 text-left text-sm font-medium ${
                  tab === t.id
                    ? "bg-[var(--accent-soft)] text-[var(--accent-strong)]"
                    : "text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </nav>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-2">
            {tab === "geral" && (
              <div>
                <Row title="Seu nome" desc="Como a Nova te chama e o que aparece no seu perfil.">
                  <input
                    type="text"
                    value={settings.userName}
                    onChange={(e) => set({ userName: e.target.value })}
                    placeholder="Seu nome"
                    aria-label="Seu nome"
                    {...FIELDS.chatReply.userName}
                    className="w-40 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  />
                </Row>
                <Row title="Modelo padrão" desc="Quem responde quando você abre uma conversa nova.">
                  <select
                    value={settings.defaultEngine}
                    onChange={(e) => {
                      set({ defaultEngine: e.target.value });
                      onSelectEngine(e.target.value);
                    }}
                    aria-label="Modelo padrão"
                    className="max-w-[220px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  >
                    <optgroup label="Modelos da Nova">
                      {(Object.keys(BUILTIN_MODELS) as BuiltinModel[]).map((m) => (
                        <option key={m} value={`builtin:${m}`}>
                          {BUILTIN_MODELS[m].label} — {BUILTIN_MODELS[m].desc}
                        </option>
                      ))}
                    </optgroup>
                    {connections.some((c) => c.enabled) && (
                      <optgroup label="Minhas IAs salvas (API)">
                        {connections
                          .filter((c) => c.enabled)
                          .map((c) => (
                            <option key={c.id} value={`conn:${c.id}`}>
                              {connectionLabel(c)}
                            </option>
                          ))}
                      </optgroup>
                    )}
                  </select>
                </Row>
                <Row title="Enter para enviar" desc="Com Enter desligado, Enter quebra a linha e o botão envia.">
                  <Switch label="Enter para enviar" checked={settings.enterToSend} onChange={(v) => set({ enterToSend: v })} />
                </Row>
                <Row title="Mostrar sugestões" desc="Chips de ideias na tela inicial do chat.">
                  <Switch label="Mostrar sugestões" checked={settings.showSuggestions} onChange={(v) => set({ showSuggestions: v })} />
                </Row>
                <Row
                  title="Instalar a Nova como app"
                  desc={
                    isInstalled
                      ? "A Nova já está instalada neste aparelho, abrindo em tela cheia pelo ícone."
                      : "Coloca um ícone da Nova na tela inicial do celular e ela abre em tela cheia, como um aplicativo."
                  }
                >
                  {isInstalled ? (
                    <span className="rounded-xl bg-[var(--teal-soft)] px-4 py-2 text-sm font-semibold text-[var(--teal)]">
                      Instalada ✓
                    </span>
                  ) : installPrompt ? (
                    <button
                      type="button"
                      onClick={() => {
                        void installPrompt.prompt().catch(() => {
                          notify(
                            "A instalação não abriu agora. No menu do navegador, toque em “Adicionar à tela inicial”.",
                            "warn",
                          );
                        });
                      }}
                      className="rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--accent-strong)]"
                    >
                      Instalar
                    </button>
                  ) : (
                    <span className="max-w-[190px] text-right text-[13px] leading-snug text-[var(--dim)]">
                      No menu do navegador: <strong className="text-[var(--text)]">“Adicionar à tela inicial”</strong>
                    </span>
                  )}
                </Row>
              </div>
            )}

            {tab === "aparencia" && (
              <div>
                <Row title="Tema" desc="Aplicado na hora, na apresentação e no chat.">
                  <div className="flex rounded-xl border border-[var(--border)] p-1" role="group" aria-label="Tema">
                    {(["claro", "escuro", "sistema"] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => set({ theme: t })}
                        aria-pressed={settings.theme === t}
                        className={`rounded-lg px-3 py-1.5 text-sm font-medium capitalize ${
                          settings.theme === t
                            ? "bg-[var(--accent)] text-white"
                            : "text-[var(--dim)] hover:text-[var(--text)]"
                        }`}
                        style={{ minHeight: 32 }}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </Row>
                <Row title="Tamanho do texto do chat" desc={`${Math.round(settings.fontScale * 100)}% do tamanho padrão.`}>
                  <input
                    type="range"
                    min={0.9}
                    max={1.15}
                    step={0.05}
                    value={settings.fontScale}
                    onChange={(e) => set({ fontScale: Number(e.target.value) })}
                    aria-label="Tamanho do texto do chat"
                    className="w-36 accent-[var(--accent)]"
                  />
                </Row>
                <Row title="Animações da mascote" desc="A Nova respira, flutua e reage ao toque.">
                  <Switch label="Animações da mascote" checked={settings.mascotAnim} onChange={(v) => set({ mascotAnim: v })} />
                </Row>
              </div>
            )}

            {tab === "voz" && (
              <div>
                <Row title="Ler respostas em voz alta" desc="A Nova lê cada resposta nova assim que ela chega.">
                  <Switch label="Ler respostas em voz alta" checked={settings.voiceRead} onChange={(v) => set({ voiceRead: v })} />
                </Row>
                <Row title="Velocidade da voz" desc={`${settings.voiceRate.toFixed(1)}× — vale para a leitura e para o teste.`}>
                  <input
                    type="range"
                    min={0.7}
                    max={1.4}
                    step={0.1}
                    value={settings.voiceRate}
                    onChange={(e) => set({ voiceRate: Number(e.target.value) })}
                    aria-label="Velocidade da voz"
                    className="w-36 accent-[var(--accent)]"
                  />
                </Row>
                <Row title="Testar a voz" desc="Ouça uma frase de exemplo com as configurações atuais.">
                  <button
                    type="button"
                    onClick={() =>
                      speakText(
                        "Olá! Eu sou a Nova. É assim que eu vou ler as respostas para você.",
                        settings.voiceRate,
                      )
                    }
                    className="rounded-xl bg-[var(--teal)] px-4 py-2 text-sm font-semibold text-white hover:opacity-90"
                  >
                    Ouvir teste
                  </button>
                </Row>
                <p className="py-4 text-[13px] leading-relaxed text-[var(--dim)]">
                  O botão de microfone no chat usa o ditado por voz do seu
                  navegador, quando ele oferece esse recurso. A leitura em voz
                  alta usa as vozes instaladas no seu aparelho. Com o{" "}
                  <strong className="text-[var(--text)]">Modo voz</strong> ligado
                  na barra de escrever do chat, a conversa é falada dos dois
                  lados: você fala a pergunta (ela envia sozinha) e a Nova lê a
                  resposta em voz alta, mesmo com a leitura automática daqui
                  desligada.
                </p>
              </div>
            )}

            {tab === "api" && (
              <div className="py-2" ref={formTopRef}>
                <p className="text-sm leading-relaxed text-[var(--dim)]">
                  Conecte as suas próprias IAs: escolha o provedor, cole a
                  chave e teste. Você pode salvar quantas quiser, editar ou
                  apagar cada uma e ligar/desligar as que não estiver usando.
                  As chamadas saem pelo <strong className="text-[var(--text)]">servidor da Nova</strong>,
                  então não há bloqueio de navegador (CORS). As chaves ficam
                  salvas <strong className="text-[var(--text)]">neste navegador, neste aparelho</strong> —
                  nunca no servidor da Nova nem embutidas no código.
                </p>
                <div className="mt-3 rounded-xl bg-[var(--bg)] px-3 py-2.5 text-[13px] leading-relaxed text-[var(--dim)]">
                  <strong className="text-[var(--text)]">E vídeo de verdade?</strong>{" "}
                  {connections.some((c) => c.enabled && looksLikeVideoModel(c.model)) ? (
                    <>
                      Você já tem uma conexão cujo modelo parece ser de vídeo (
                      {connections
                        .filter((c) => c.enabled && looksLikeVideoModel(c.model))
                        .map((c) => c.model)
                        .join(", ")}
                      ). A geração de vídeo por ela ainda não está ligada nesta
                      versão da Nova — por enquanto, o modo vídeo entrega roteiro,
                      storyboard e o prompt prontos (a prévia), sem fingir que gerou
                      um vídeo.
                    </>
                  ) : (
                    <>
                      Quando você salvar uma conexão com um modelo de vídeo (Veo,
                      Sora, Kling, Luma…), a Nova reconhece aqui. Nesta versão, o
                      modo vídeo ainda trabalha como prévia — roteiro, storyboard e
                      prompt prontos — porque a geração de vídeo por essas conexões
                      ainda não está ligada.
                    </>
                  )}
                </div>

                {editingId &&
                  (() => {
                    const editing = connections.find((c) => c.id === editingId);
                    return editing ? (
                      <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl bg-[var(--accent-soft)] px-3 py-2.5 text-sm text-[var(--text)]">
                        <span className="min-w-0 flex-1">
                          Editando <strong>{connectionLabel(editing)}</strong> —
                          salvar atualiza esta conexão, sem criar outra.
                        </span>
                        <button
                          type="button"
                          onClick={cancelEdit}
                          className="shrink-0 rounded-lg bg-[var(--surface)] px-3 py-1.5 text-[13px] font-semibold text-[var(--accent-strong)]"
                          style={{ minHeight: 32 }}
                        >
                          Nova conexão
                        </button>
                      </div>
                    ) : null;
                  })()}

                <label className="mt-5 block text-sm font-semibold text-[var(--text)]" htmlFor="api-provider">
                  Provedor
                </label>
                <select
                  id="api-provider"
                  value={provider}
                  onChange={(e) => {
                    const p = e.target.value as ProviderId;
                    setProvider(p);
                    setModel(PROVIDERS[p].model);
                    setTestState({ state: "idle", message: "", modelUsed: "", stamp: "" });
                  }}
                  className="mt-1.5 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                >
                  {(Object.keys(PROVIDERS) as ProviderId[]).map((p) => (
                    <option key={p} value={p}>
                      {PROVIDERS[p].label}
                    </option>
                  ))}
                </select>

                <label className="mt-4 block text-sm font-semibold text-[var(--text)]" htmlFor="api-key">
                  Chave de API
                </label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    id="api-key"
                    type={showKey ? "text" : "password"}
                    value={key}
                    onChange={(e) => handleKeyChange(e.target.value)}
                    onPaste={(e) => {
                      const text = e.clipboardData.getData("text");
                      if (text) {
                        e.preventDefault();
                        handleKeyChange(text);
                      }
                    }}
                    placeholder={providerInfo.keyHint}
                    autoComplete="off"
                    spellCheck={false}
                    {...FIELDS.testConnection.apiKey}
                    className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 font-mono text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? "Ocultar chave" : "Mostrar chave"}
                    className="shrink-0 rounded-xl border border-[var(--border)] px-3 text-sm font-medium text-[var(--dim)] hover:text-[var(--text)]"
                  >
                    {showKey ? "Ocultar" : "Mostrar"}
                  </button>
                </div>
                <p className="mt-1.5 text-[13px] text-[var(--dim)]">
                  Colou com texto ao redor? A Nova extrai só a chave e limpa
                  caracteres invisíveis automaticamente.
                  {providerInfo.keyUrl && (
                    <>
                      {" "}
                      <a
                        href={providerInfo.keyUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="font-medium text-[var(--teal)] underline underline-offset-2"
                      >
                        Pegar minha chave
                      </a>
                    </>
                  )}
                </p>

                <label className="mt-4 block text-sm font-semibold text-[var(--text)]" htmlFor="api-model">
                  Modelo
                </label>
                <input
                  id="api-model"
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  onBlur={() => setModel(cleanModelName(provider, model))}
                  placeholder={providerInfo.model || "ex.: gpt-4o-mini"}
                  autoComplete="off"
                  spellCheck={false}
                  {...FIELDS.testConnection.model}
                  className="mt-1.5 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 font-mono text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                />
                {provider === "google" && (
                  <p className="mt-1.5 text-[13px] text-[var(--dim)]">
                    No teste, a Nova confere os modelos que a sua chave acessa
                    de verdade e troca sozinha se o modelo configurado tiver
                    sido aposentado.
                  </p>
                )}

                {provider === "custom" && (
                  <>
                    <label className="mt-4 block text-sm font-semibold text-[var(--text)]" htmlFor="api-base">
                      URL base do provedor
                    </label>
                    <input
                      id="api-base"
                      type="text"
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      placeholder="https://seu-provedor.com/v1"
                      autoComplete="off"
                      spellCheck={false}
                      {...FIELDS.testConnection.baseUrl}
                      className="mt-1.5 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 font-mono text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                    />
                    <p className="mt-1.5 text-[13px] text-[var(--dim)]">
                      Qualquer serviço compatível com a API da OpenAI funciona:
                      OpenRouter, Groq, Together, um Ollama exposto, etc.
                    </p>
                  </>
                )}

                <div className="mt-5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleTestForm()}
                    disabled={testMutation.isPending}
                    className="rounded-xl border border-[var(--teal)] px-4 py-2.5 text-sm font-semibold text-[var(--teal)] hover:bg-[var(--teal-soft)] disabled:opacity-50"
                  >
                    {testMutation.isPending ? "Testando…" : "Testar conexão"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveAndUse()}
                    disabled={testMutation.isPending}
                    className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[var(--accent-strong)] disabled:opacity-50"
                  >
                    {editingId
                      ? "Salvar alterações e usar no chat"
                      : "Salvar e usar no chat"}
                  </button>
                </div>

                {testState.state !== "idle" && (
                  <p
                    role="status"
                    className={`mt-3 rounded-xl px-3 py-2.5 text-sm leading-relaxed ${
                      testState.state === "ok"
                        ? "bg-[var(--teal-soft)] text-[var(--text)]"
                        : "bg-[#fbeae7] text-[var(--danger)] dark:bg-[#3d1f1a]"
                    }`}
                  >
                    {testState.state === "ok" ? "✓ " : "⚠ "}
                    {testState.message}
                  </p>
                )}

                <h3 className="mt-7 text-sm font-bold uppercase tracking-wide text-[var(--dim)]">
                  Minhas IAs salvas
                </h3>
                {connections.length === 0 ? (
                  <p className="mt-2 text-sm text-[var(--dim)]">
                    Nenhuma IA salva ainda. Cole uma chave acima e clique em
                    “Salvar e usar no chat” — ela fica salva aqui para as
                    próximas visitas.
                  </p>
                ) : (
                  <ul className="mt-2 divide-y divide-[var(--border)]">
                    {connections.map((c) => {
                      const active = activeEngineKey === `conn:${c.id}`;
                      const confirming = confirmRemoveId === c.id;
                      return (
                        <li key={c.id} className="py-3">
                          <div className="flex items-start gap-3">
                            <div
                              className={`min-w-0 flex-1 ${c.enabled ? "" : "opacity-55"}`}
                            >
                              <span className="block truncate text-sm font-semibold text-[var(--text)]">
                                {connectionLabel(c)}
                              </span>
                              <span className="block text-[13px] text-[var(--dim)]">
                                {!c.enabled &&
                                  "Desligada — salva, mas fora do chat"}
                                {c.enabled && c.status === "ok" &&
                                  (active
                                    ? "Funcionando ✓ · respondendo agora no chat"
                                    : "Funcionando ✓")}
                                {c.enabled && c.status === "error" &&
                                  "Erro na conexão — toque em Editar para revisar"}
                                {c.enabled && c.status === "untested" &&
                                  "Salva, ainda não testada"}
                              </span>
                            </div>
                            <span
                              aria-hidden
                              className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${
                                !c.enabled
                                  ? "bg-[var(--border)]"
                                  : c.status === "ok"
                                    ? "bg-[var(--ok)]"
                                    : c.status === "error"
                                      ? "bg-[var(--danger)]"
                                      : "bg-[var(--dim)]"
                              }`}
                            />
                            <Switch
                              label={`${c.enabled ? "Desligar" : "Ligar"} ${connectionLabel(c)}`}
                              checked={c.enabled}
                              onChange={(v) => toggleConnection(c, v)}
                            />
                          </div>
                          <div className="mt-2 flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                onSelectEngine(`conn:${c.id}`);
                                set({ defaultEngine: `conn:${c.id}` });
                                notify(`${connectionLabel(c)} selecionada no chat.`, "ok");
                              }}
                              disabled={active || !c.enabled}
                              className="rounded-lg bg-[var(--accent-soft)] px-3 py-1.5 text-[13px] font-semibold text-[var(--accent-strong)] disabled:opacity-50"
                              style={{ minHeight: 32 }}
                            >
                              {active ? "Em uso no chat" : "Usar no chat"}
                            </button>
                            <button
                              type="button"
                              onClick={() => loadIntoForm(c)}
                              className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-[13px] font-medium text-[var(--dim)] hover:text-[var(--text)]"
                              style={{ minHeight: 32 }}
                            >
                              Editar
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleTestConnection(c)}
                              disabled={testMutation.isPending || !c.enabled}
                              className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-[13px] font-medium text-[var(--dim)] hover:text-[var(--text)] disabled:opacity-50"
                              style={{ minHeight: 32 }}
                            >
                              Testar
                            </button>
                            {confirming ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => removeConnection(c)}
                                  className="rounded-lg bg-[var(--danger)] px-3 py-1.5 text-[13px] font-semibold text-white"
                                  style={{ minHeight: 32 }}
                                >
                                  Confirmar exclusão
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmRemoveId(null)}
                                  className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-[13px] font-medium text-[var(--dim)] hover:text-[var(--text)]"
                                  style={{ minHeight: 32 }}
                                >
                                  Cancelar
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveId(c.id)}
                                className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-[13px] font-medium text-[var(--danger)]"
                                style={{ minHeight: 32 }}
                              >
                                Apagar
                              </button>
                            )}
                          </div>
                          {c.status === "error" && c.lastMessage && (
                            <p className="mt-2 text-[13px] leading-relaxed text-[var(--danger)]">
                              {c.lastMessage}
                            </p>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}

            {tab === "dados" && (
              <div>
                <Row
                  title="Suas conversas"
                  desc={`${conversationCount} conversa(s) salva(s) no servidor da Nova, ${connections.length} IA(s) salva(s) neste navegador.`}
                >
                  <span className="text-sm text-[var(--dim)]">—</span>
                </Row>
                <Row title="Exportar conversa atual" desc="Baixa a conversa aberta em Markdown (.md).">
                  <button
                    type="button"
                    onClick={onExportConversation}
                    className="rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-semibold text-[var(--text)] hover:bg-[var(--surface-2)]"
                  >
                    Exportar
                  </button>
                </Row>
                <Row title="Nova conversa" desc="Começa uma conversa limpa agora.">
                  <button
                    type="button"
                    onClick={() => {
                      onNewConversation();
                      onClose();
                    }}
                    className="rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-semibold text-[var(--text)] hover:bg-[var(--surface-2)]"
                  >
                    Começar
                  </button>
                </Row>
                <div className="border-b border-[var(--border)] py-4">
                  <p className="text-sm font-semibold text-[var(--text)]">
                    Memória da Nova
                  </p>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--dim)]">
                    O que a Nova lembra de você entre conversas — seu nome,
                    seus projetos e o que você pedir para guardar (“lembra
                    que…”). Ela usa isso nas respostas; você pode apagar
                    qualquer item, quando quiser.
                  </p>
                  {memoriesQuery.isPending ? (
                    <p className="mt-3 text-sm text-[var(--dim)]">Carregando a memória…</p>
                  ) : (memoriesQuery.data?.memories.length ?? 0) === 0 ? (
                    <p className="mt-3 text-sm text-[var(--dim)]">
                      Nada guardado ainda. Diga no chat “meu nome é…” ou
                      “lembra que…” — ou adicione aqui embaixo.
                    </p>
                  ) : (
                    <ul className="mt-3 space-y-1.5">
                      {memoriesQuery.data?.memories.map((m) => (
                        <li
                          key={m.id}
                          className="flex items-center gap-2 rounded-xl bg-[var(--bg)] px-3 py-2"
                        >
                          <span className="min-w-0 flex-1 text-sm text-[var(--text)]">
                            {m.content}
                          </span>
                          <button
                            type="button"
                            onClick={() => deleteMemoryMutation.mutate(m.id)}
                            aria-label={`Apagar lembrança: ${m.content}`}
                            className="shrink-0 rounded-lg px-2.5 py-1 text-[13px] font-semibold text-[var(--danger)] hover:bg-[var(--surface-2)]"
                            style={{ minHeight: 28 }}
                          >
                            Apagar
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <label className="sr-only" htmlFor="new-memory">
                      Nova lembrança para a Nova guardar
                    </label>
                    <input
                      id="new-memory"
                      type="text"
                      value={newMemory}
                      onChange={(e) => setNewMemory(e.target.value)}
                      placeholder="Ex.: Meu projeto é uma loja de roupas"
                      {...FIELDS.addMemory.content}
                      className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                    />
                    <button
                      type="button"
                      disabled={!newMemory.trim() || addMemoryMutation.isPending}
                      onClick={() => addMemoryMutation.mutate(newMemory.trim())}
                      className="rounded-xl bg-[var(--teal)] px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
                    >
                      Guardar
                    </button>
                    {(memoriesQuery.data?.memories.length ?? 0) > 0 &&
                      (confirmClearMemories ? (
                        <button
                          type="button"
                          onClick={() => clearMemoriesMutation.mutate()}
                          disabled={clearMemoriesMutation.isPending}
                          className="rounded-xl bg-[var(--danger)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                        >
                          Confirmar: esquecer tudo
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmClearMemories(true)}
                          className="rounded-xl border border-[var(--danger)] px-4 py-2 text-sm font-semibold text-[var(--danger)]"
                        >
                          Esquecer tudo
                        </button>
                      ))}
                  </div>
                </div>
                <Row
                  title="Apagar todas as conversas"
                  desc="Remove conversas, mensagens, imagens da galeria, a memória da Nova e os projetos publicados salvos no servidor. As suas IAs salvas não são afetadas — apague cada chave em Configurações → Chave de API."
                >
                  {confirmClear ? (
                    <button
                      type="button"
                      onClick={() => clearMutation.mutate()}
                      disabled={clearMutation.isPending}
                      className="rounded-xl bg-[var(--danger)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                    >
                      {clearMutation.isPending ? "Apagando…" : "Confirmar exclusão"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClear(true)}
                      className="rounded-xl border border-[var(--danger)] px-4 py-2 text-sm font-semibold text-[var(--danger)]"
                    >
                      Apagar tudo
                    </button>
                  )}
                </Row>
                <Row title="Restaurar padrões" desc="Volta tema, voz, texto e modelo padrão ao original. Não apaga conversas nem conexões.">
                  <button
                    type="button"
                    onClick={() => {
                      onSettings({
                        ...settings,
                        theme: "sistema",
                        fontScale: 1,
                        mascotAnim: true,
                        enterToSend: true,
                        showSuggestions: true,
                        voiceRead: false,
                        voiceRate: 1,
                        defaultEngine: "builtin:flash",
                      });
                      onSelectEngine("builtin:flash");
                      notify("Configurações restauradas.", "ok");
                    }}
                    className="rounded-xl border border-[var(--border)] px-4 py-2 text-sm font-semibold text-[var(--text)] hover:bg-[var(--surface-2)]"
                  >
                    Restaurar
                  </button>
                </Row>
              </div>
            )}
          </div>
        </div>

        <div className="flex justify-end border-t border-[var(--border)] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[var(--accent-strong)]"
          >
            Concluir
          </button>
        </div>
      </div>
    </div>
  );
}
