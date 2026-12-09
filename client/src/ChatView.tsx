import {
useCallback,
useEffect,
useMemo,
useRef,
useState,
type FormEvent,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import { fileToBase64 } from "@hatch/space-sdk/client";
import { api, type ApiResponse } from "./api";
import type { Actions } from "../../server/src/actions";
import { Markdown } from "./markdown";
import { ImageLightbox } from "./ImageLightbox";
import { extractProject, ProjectPreview } from "./ProjectPreview";
import { Mascot, MiniMascot } from "./Mascot";
import {
BUILTIN_MODELS,
FILE_FORMATS,
FILE_FORMAT_LIST,
MODES,
connectionLabel,
connectionShort,
copyText,
detectFileFormatFromPrompt,
looksLikeVideoModel,
speakText,
stopSpeaking,
type BuiltinModel,
type Connection,
type FileFormatId,
type ModeId,
type Settings,
} from "./lib";
import type { SettingsTab } from "./SettingsModal";

type ConversationRow = ApiResponse<typeof api, "listConversations">["conversations"][number];

const FIELDS = actionFields<typeof Actions>();
type MessageRow = ApiResponse<typeof api, "getMessages">["messages"][number];

export interface EnterRequest {
  mode?: ModeId;
  nonce: number;
}

const SUGGESTIONS: Record<ModeId, string[]> = {
  chat: [
    "Me explica um assunto difícil de um jeito simples",
    "Escreve um e-mail educado pedindo um aumento",
    "Me dá ideias de presente para quem ama cozinhar",
  ],
  codigo: [
    "Cria um site de uma cafeteria pra mim",
    "Cria um contador em JavaScript",
    "Faz uma calculadora em Python com o código completo",
  ],
  imagem: [
    "Um castelo flutuante ao pôr do sol, ilustração detalhada",
    "Um robô simpático tomando café numa padaria aconchegante",
    "Uma raposa de cachecol teal numa floresta nevada",
  ],
  video: [
    "Roteiro de um vídeo de 30 segundos sobre café",
    "Storyboard de um clipe de viagem para a praia",
    "Prompt de vídeo: um foguete de papel sobrevoando uma cidade",
  ],
  automacao: [
    "Monta uma rotina de estudos de 2 horas por dia",
    "Checklist completo para lançar uma loja online",
    "Um plano semanal para organizar minhas tarefas",
  ],
  arquivo: [
    "Um currículo completo em PDF",
    "Uma carta de apresentação em Word",
    "Uma planilha de controle de gastos do mês em CSV",
  ],
};

const TRY_ITEMS: Array<{ label: string; sub: string; prompt: string; mode: ModeId }> = [
  { label: "Criar um site", sub: "Prévia ao vivo — edite e veja na hora", prompt: "Cria um site de uma cafeteria pra mim", mode: "codigo" },
  { label: "Contador em JavaScript", sub: "Código completo e explicado", prompt: "Cria um contador em JavaScript", mode: "codigo" },
  { label: "Gerar uma imagem", sub: "A Nova cria de verdade", prompt: "Um castelo flutuante ao pôr do sol, ilustração detalhada", mode: "imagem" },
  { label: "Roteiro de vídeo", sub: "Cena a cena, pronto para gravar", prompt: "Roteiro de um vídeo de 30 segundos sobre café", mode: "video" },
  { label: "Gerar um arquivo", sub: "PDF, Word, texto ou planilha para baixar", prompt: "Uma lista de compras da semana para 2 pessoas", mode: "arquivo" },
  { label: "Currículo em PDF", sub: "Documento PDF de verdade para baixar", prompt: "Um currículo completo em PDF para uma vaga de atendimento ao cliente", mode: "arquivo" },
];

function ModeIcon({ mode, size = 18 }: { mode: ModeId; size?: number }) {
  const paths: Record<ModeId, React.ReactNode> = {
    chat: <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />,
    codigo: <path d="m16 18 6-6-6-6M8 6l-6 6 6 6" />,
    imagem: (
      <>
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <circle cx="9" cy="9" r="2" />
        <path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21" />
      </>
    ),
    video: (
      <>
        <path d="m22 8-6 4 6 4V8Z" />
        <rect x="2" y="6" width="14" height="12" rx="2" />
      </>
    ),
    automacao: (
      <>
        <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
        <circle cx="12" cy="12" r="4" />
      </>
    ),
    arquivo: (
      <>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6M9 13h6M9 17h6" />
      </>
    ),
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {paths[mode]}
    </svg>
  );
}

/** Arquivo anexado para análise: texto já lido no aparelho, ou o conteúdo
 *  em base64 (PDF e imagem) para o servidor extrair/ler. */
interface PendingAttachment {
  name: string;
  mimeType: string;
  kind: "text" | "pdf" | "image";
  textContent?: string;
  dataBase64?: string;
  note: string;
}

type CompareSide = { label: string; text: string; error: string };

interface SpeechRecognitionEventLike {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function ChatView({
  settings,
  connections,
  engineKey,
  onSelectEngine,
  onOpenSettings,
  onBackHome,
  notify,
  enterRequest,
  newChatSignal,
  onRegisterExport,
}: {
  settings: Settings;
  connections: Connection[];
  engineKey: string;
  onSelectEngine: (key: string) => void;
  onOpenSettings: (tab: SettingsTab) => void;
  onBackHome: () => void;
  notify: (msg: string, kind?: "ok" | "warn" | "error") => void;
  enterRequest: EnterRequest;
  newChatSignal: number;
  onRegisterExport: (fn: () => void) => void;
}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<ModeId>("chat");
  const [activeId, setActiveId] = useState<number | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [input, setInput] = useState("");
  const [plusOpen, setPlusOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [viewerImage, setViewerImage] = useState<{ url: string; alt: string } | null>(null);
  const [filesOpen, setFilesOpen] = useState(false);
  const [fileFormat, setFileFormat] = useState<FileFormatId>("txt");
  const [sending, setSending] = useState(false);
  const [pendingKind, setPendingKind] = useState<"chat" | "image" | "file" | "code">("chat");
  const [freshImageId, setFreshImageId] = useState<number | null>(null);
  const [freshFileId, setFreshFileId] = useState<number | null>(null);
  const [freshCodeId, setFreshCodeId] = useState<number | null>(null);
  const [echo, setEcho] = useState<string | null>(null);
  const [notices, setNotices] = useState<Record<number, string>>({});
  const [listening, setListening] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  /* Cancelamento do envio: cada envio ganha um número (época). Cancelar
     marca a época como cancelada — a interface para na hora, a mensagem
     volta para a barra de escrever e, quando a resposta tardia chega do
     servidor, ela é descartada (discardReply) em vez de entrar na
     conversa. Vale mesmo com a Nova já respondendo. */
  const sendEpochRef = useRef(0);
  const cancelledEpochsRef = useRef<Set<number>>(new Set());
  const activeSendRef = useRef<{
    epoch: number;
    text: string;
    attachment: PendingAttachment | null;
  } | null>(null);
  const sendingRef = useRef(false);

  useEffect(() => {
    sendingRef.current = sending;
  }, [sending]);

  /** Verdadeiro quando o último envio foi cancelado e nenhum outro está
   *  em andamento — usado para um erro tardio do envio cancelado não
   *  virar aviso na tela. */
  const lastSendWasCancelled = useCallback(
    () =>
      activeSendRef.current == null &&
      cancelledEpochsRef.current.has(sendEpochRef.current),
    [],
  );

  const discardLateReply = useCallback((conversationId: number, messageId: number) => {
    if (!messageId) return;
    void api
      .discardReply({ conversationId, messageId })
      .catch(() => {
        // Descarte é melhor-esforço: se a chamada falhar, a resposta
        // cancelada pode reaparecer quando a conversa for recarregada.
      });
  }, []);

  const cancelSend = useCallback(() => {
    if (!sendingRef.current) return;
    const active = activeSendRef.current;
    if (active) {
      cancelledEpochsRef.current.add(active.epoch);
      // A mensagem (e o anexo, se havia) volta para a barra de escrever,
      // pronta para editar ou enviar de novo.
      if (active.text) setInput(active.text);
      if (active.attachment) setAttachment(active.attachment);
    }
    activeSendRef.current = null;
    setSending(false);
    setEcho(null);
    stopSpeaking();
    recognitionRef.current?.stop();
    setListening(false);
    notify(
      "Envio cancelado — interrompi a Nova. Se a resposta chegar depois, ela é descartada e não entra na conversa.",
      "warn",
    );
    inputRef.current?.focus();
  }, [notify]);

  /* Anexo para análise, modo voz, comparação de IAs, projetos
     publicados, edição de imagem da galeria e reações da mascote. */
  const [attachment, setAttachment] = useState<PendingAttachment | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [voiceMode, setVoiceMode] = useState(false);
  const voiceModeRef = useRef(false);
  const autoSendRef = useRef(false);
  const sendRef = useRef<((text: string, forcedMode?: ModeId) => Promise<void>) | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareA, setCompareA] = useState<string>("");
  const [compareB, setCompareB] = useState<string>("");
  const [compareQuestion, setCompareQuestion] = useState("");
  const [compareResult, setCompareResult] = useState<{ a: CompareSide; b: CompareSide } | null>(null);
  const [publicationsOpen, setPublicationsOpen] = useState(false);
  const [pubCodeInput, setPubCodeInput] = useState("");
  const [openedPub, setOpenedPub] = useState<{ title: string; html: string } | null>(null);
  const [galleryEdit, setGalleryEdit] = useState<{ prompt: string } | null>(null);
  const [galleryEditText, setGalleryEditText] = useState("");
  const [reaction, setReaction] = useState<{ id: number; text: string } | null>(null);
  const reactionTimer = useRef<number | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const [mascotAsleep, setMascotAsleep] = useState(false);

  const celebrate = useCallback((text: string) => {
    lastActivityRef.current = Date.now();
    setMascotAsleep(false);
    if (reactionTimer.current) window.clearTimeout(reactionTimer.current);
    setReaction({ id: Date.now(), text });
    reactionTimer.current = window.setTimeout(() => setReaction(null), 4600);
  }, []);

  /* A mascote cochila depois de 2 minutos sem atividade no chat. */
  useEffect(() => {
    const t = window.setInterval(() => {
      setMascotAsleep(Date.now() - lastActivityRef.current > 120_000);
    }, 15000);
    return () => window.clearInterval(t);
  }, []);

  const conversationsQuery = useQuery({
    queryKey: ["conversations"],
    queryFn: () => api.listConversations({ limit: 50 }),
  });
  const conversations: ConversationRow[] = conversationsQuery.data?.conversations ?? [];

  const messagesQuery = useQuery({
    queryKey: ["messages", activeId],
    queryFn: () => api.getMessages({ conversationId: activeId as number }),
    enabled: activeId != null,
  });
  const messages: MessageRow[] = messagesQuery.data?.messages ?? [];

  const galleryQuery = useQuery({
    queryKey: ["gallery"],
    queryFn: () => api.listGallery({ limit: 60 }),
    enabled: galleryOpen,
  });

  const filesQuery = useQuery({
    queryKey: ["files"],
    queryFn: () => api.listFiles({ limit: 60 }),
    enabled: filesOpen,
  });

  const publicationsQuery = useQuery({
    queryKey: ["publications"],
    queryFn: () => api.listPublications({ limit: 50 }),
    enabled: publicationsOpen,
  });

  /* ------------------------------------------------------------ engine */
  const activeConnection: Connection | null = useMemo(() => {
    if (!engineKey.startsWith("conn:")) return null;
    return connections.find((c) => c.id === engineKey.slice(5)) ?? null;
  }, [engineKey, connections]);

  const builtinModel: BuiltinModel = engineKey.startsWith("builtin:")
    ? (engineKey.slice(8) as BuiltinModel)
    : "flash";

  const engineLabel = activeConnection
    ? connectionLabel(activeConnection)
    : BUILTIN_MODELS[builtinModel].label;
  const engineIsApi = activeConnection != null;

  const resolveEngine = useCallback((): Parameters<typeof api.chatReply>[0]["engine"] => {
    if (activeConnection) {
      return {
        kind: "api",
        provider: activeConnection.provider,
        apiKey: activeConnection.key,
        model: activeConnection.model,
        baseUrl: activeConnection.baseUrl || undefined,
      };
    }
    return { kind: "builtin", model: builtinModel };
  }, [activeConnection, builtinModel]);

  /* Mesmo resolvedor, para uma chave de motor qualquer — é o que a
     Comparação de IAs usa para montar os dois lados. */
  const resolveEngineForKey = useCallback(
    (key: string): Parameters<typeof api.chatReply>[0]["engine"] => {
      if (key.startsWith("conn:")) {
        const conn = connections.find((c) => c.id === key.slice(5));
        if (conn) {
          return {
            kind: "api",
            provider: conn.provider,
            apiKey: conn.key,
            model: conn.model,
            baseUrl: conn.baseUrl || undefined,
          };
        }
      }
      const model = key.startsWith("builtin:")
        ? (key.slice(8) as BuiltinModel)
        : "flash";
      return { kind: "builtin", model };
    },
    [connections],
  );

  const engineOptions = useMemo(() => {
    const opts: Array<{ key: string; label: string }> = (
      Object.keys(BUILTIN_MODELS) as BuiltinModel[]
    ).map((m) => ({
      key: `builtin:${m}`,
      label: `${BUILTIN_MODELS[m].label} (Nova)`,
    }));
    for (const c of connections.filter((c) => c.enabled)) {
      opts.push({ key: `conn:${c.id}`, label: connectionLabel(c) });
    }
    return opts;
  }, [connections]);

  /* --------------------------------------------------------- lifecycle */
  useEffect(() => {
    if (enterRequest.mode) setMode(enterRequest.mode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enterRequest.nonce]);

  const startNewConversation = useCallback(() => {
    setActiveId(null);
    setEcho(null);
    setInput("");
    stopSpeaking();
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (newChatSignal > 0) startNewConversation();
  }, [newChatSignal, startNewConversation]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, sending, echo, activeId]);

  useEffect(() => {
    const ta = inputRef.current;
    if (ta) {
      ta.style.height = "auto";
      ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`;
    }
  }, [input]);

  /* ------------------------------------------------------------ export */
  const exportConversation = useCallback(() => {
    if (activeId == null || messages.length === 0) {
      notify("Abra uma conversa com mensagens para exportar.", "warn");
      return;
    }
    const title =
      conversations.find((c) => c.id === activeId)?.title ?? "Conversa com a Nova";
    const body = messages
      .map((m) =>
        m.role === "user"
          ? `## Você\n\n${m.content}`
          : `## Nova (${m.engineLabel || "Nova"})\n\n${m.content}${m.imageUrl ? `\n\n![Imagem gerada](${m.imageUrl})` : ""}${m.fileName ? `\n\nArquivo gerado: ${m.fileName}` : ""}`,
      )
      .join("\n\n");
    const blob = new Blob([`# ${title}\n\n${body}\n`], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "nova-conversa.md";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    notify("Conversa exportada em Markdown.", "ok");
  }, [activeId, messages, conversations, notify]);

  useEffect(() => {
    onRegisterExport(exportConversation);
  }, [exportConversation, onRegisterExport]);

  /* -------------------------------------------------------------- send */
  const chatMutation = useMutation({
    mutationFn: async (args: Parameters<typeof api.chatReply>[0]) =>
      await api.chatReply(args),
    onError: (err) => {
      if (lastSendWasCancelled()) return;
      setSending(false);
      setEcho(null);
      notify(
        err instanceof Error
          ? err.message
          : "Não consegui enviar agora. Tente de novo.",
        "error",
      );
    },
  });

  const imageMutation = useMutation({
    mutationFn: async (args: Parameters<typeof api.generateImage>[0]) =>
      await api.generateImage(args),
    onError: (err) => {
      if (lastSendWasCancelled()) return;
      setSending(false);
      setEcho(null);
      notify(
        err instanceof Error
          ? `Não consegui gerar a imagem: ${err.message}`
          : "Não consegui gerar a imagem agora. Tente de novo.",
        "error",
      );
    },
  });

  const fileMutation = useMutation({
    mutationFn: async (args: Parameters<typeof api.generateFile>[0]) =>
      await api.generateFile(args),
    onError: (err) => {
      if (lastSendWasCancelled()) return;
      setSending(false);
      setEcho(null);
      notify(
        err instanceof Error
          ? `Não consegui gerar o arquivo: ${err.message}`
          : "Não consegui gerar o arquivo agora. Tente de novo.",
        "error",
      );
    },
  });

  const analyzeMutation = useMutation({
    mutationFn: async (args: Parameters<typeof api.analyzeAttachment>[0]) =>
      await api.analyzeAttachment(args),
    onError: (err) => {
      if (lastSendWasCancelled()) return;
      setSending(false);
      setEcho(null);
      notify(
        err instanceof Error
          ? err.message
          : "Não consegui analisar o arquivo agora. Tente de novo.",
        "error",
      );
    },
  });

  const editImageMutation = useMutation({
    mutationFn: async (args: Parameters<typeof api.editImage>[0]) =>
      await api.editImage(args),
    onError: (err) => {
      if (lastSendWasCancelled()) return;
      setSending(false);
      setEcho(null);
      notify(
        err instanceof Error
          ? `Não consegui editar a imagem: ${err.message}`
          : "Não consegui editar a imagem agora. Tente de novo.",
        "error",
      );
    },
  });

  const compareMutation = useMutation({
    mutationFn: async (args: Parameters<typeof api.compareReplies>[0]) =>
      await api.compareReplies(args),
    onError: (err) => {
      notify(
        err instanceof Error
          ? err.message
          : "Não consegui comparar agora. Tente de novo.",
        "error",
      );
    },
  });

  const openPubMutation = useMutation({
    mutationFn: async (code: string) => await api.getPublication({ code }),
    onError: (err) => {
      notify(
        err instanceof Error ? err.message : "Não consegui abrir esse projeto.",
        "error",
      );
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => await api.deleteConversation({ conversationId: id }),
    onSuccess: (_data, id) => {
      if (id === activeId) setActiveId(null);
      void queryClient.invalidateQueries({ queryKey: ["conversations"] });
      notify("Conversa apagada.", "ok");
    },
    onError: (err) =>
      notify(err instanceof Error ? err.message : "Não consegui apagar.", "error"),
  });

  const send = useCallback(
    async (rawText: string, forcedMode?: ModeId) => {
      const text = rawText.trim();
      if (sending) return;
      if (!text && !attachment) return;
      lastActivityRef.current = Date.now();
      setMascotAsleep(false);
      const useMode = forcedMode ?? mode;
      const epoch = ++sendEpochRef.current;
      activeSendRef.current = { epoch, text, attachment };
      const wasCancelled = () => cancelledEpochsRef.current.has(epoch);
      const finishSend = () => {
        if (activeSendRef.current?.epoch === epoch) activeSendRef.current = null;
      };
      setSending(true);
      setPendingKind(
        useMode === "imagem"
          ? "image"
          : useMode === "arquivo"
            ? "file"
            : useMode === "codigo"
              ? "code"
              : "chat",
      );
      setEcho(text || (attachment ? `Arquivo anexado: ${attachment.name}` : text));
      setInput("");
      setPlusOpen(false);

      /* Com arquivo anexado, a mensagem vira análise do arquivo — a
         pergunta é o texto digitado (ou o resumo padrão, se vier vazio). */
      if (attachment) {
        const att = attachment;
        setAttachment(null);
        analyzeMutation.mutate(
          {
            conversationId: activeId,
            prompt: text,
            fileName: att.name,
            mimeType: att.mimeType,
            kind: att.kind,
            textContent: att.textContent,
            dataBase64: att.dataBase64,
            userName: settings.userName,
            engine: resolveEngine(),
          },
          {
            onSuccess: (data) => {
              if (wasCancelled()) {
                discardLateReply(data.conversationId, data.messageId);
                return;
              }
              finishSend();
              setActiveId(data.conversationId);
              setSending(false);
              setEcho(null);
              if (data.usedFallback && att.kind !== "image") {
                setNotices((prev) => ({ ...prev, [data.messageId]: data.fallbackReason }));
                notify(
                  `Não consegui usar a sua IA conectada agora: ${data.fallbackReason} Analisei o arquivo com o motor da Nova.`,
                  "warn",
                );
              }
              void queryClient.invalidateQueries({ queryKey: ["messages", data.conversationId] });
              void queryClient.invalidateQueries({ queryKey: ["conversations"] });
              if ((settings.voiceRead || voiceModeRef.current) && data.text) {
                speakText(data.text, settings.voiceRate);
              }
            },
          },
        );
        return;
      }

      if (useMode === "imagem") {
        imageMutation.mutate(
          { conversationId: activeId, prompt: text, orientation: "square" },
          {
            onSuccess: (data) => {
              if (wasCancelled()) {
                discardLateReply(data.conversationId, data.messageId);
                return;
              }
              finishSend();
              setActiveId(data.conversationId);
              setSending(false);
              setEcho(null);
              celebrate("Oba! Sua imagem ficou pronta!");
              setFreshImageId(data.messageId);
              window.setTimeout(
                () =>
                  setFreshImageId((cur) => (cur === data.messageId ? null : cur)),
                6000,
              );
              void queryClient.invalidateQueries({ queryKey: ["messages", data.conversationId] });
              void queryClient.invalidateQueries({ queryKey: ["conversations"] });
              void queryClient.invalidateQueries({ queryKey: ["gallery"] });
              if (settings.voiceRead) speakText(data.caption, settings.voiceRate);
            },
          },
        );
        return;
      }

      // Formato escrito no prompt ("em PDF", "arquivo Word") vence o botão
      // selecionado; e um pedido claro de PDF/Word com verbo de gerar/criar,
      // mesmo digitado fora do modo arquivo, já cai na geração de arquivo.
      const detectedFormat = detectFileFormatFromPrompt(text);
      const asksForPdfOrWord =
        (detectedFormat === "pdf" || detectedFormat === "docx") &&
        /gerar|gera|gere|criar|cria|crie|fazer|faz|faça|montar|monta|exportar|exporta/i.test(text);
      const wantsFile = useMode === "arquivo" || asksForPdfOrWord;
      if (wantsFile) {
        setPendingKind("file");
        const effectiveFormat = detectedFormat ?? fileFormat;
        if (detectedFormat && detectedFormat !== fileFormat) {
          setFileFormat(detectedFormat);
        }
        if (useMode !== "arquivo") setMode("arquivo");
        const fileHistory = [
          ...messages
            .slice(-20)
            .map((m) => ({ role: m.role, content: m.content })),
          { role: "user" as const, content: text },
        ];
        while (fileHistory.length > 0 && fileHistory[0]?.role !== "user") fileHistory.shift();
        fileMutation.mutate(
          {
            conversationId: activeId,
            prompt: text,
            format: effectiveFormat,
            userName: settings.userName,
            engine: resolveEngine(),
            messages: fileHistory,
          },
          {
            onSuccess: (data) => {
              if (wasCancelled()) {
                discardLateReply(data.conversationId, data.messageId);
                return;
              }
              finishSend();
              setActiveId(data.conversationId);
              setSending(false);
              setEcho(null);
              celebrate("Oba! Seu arquivo ficou pronto!");
              setFreshFileId(data.messageId);
              window.setTimeout(
                () =>
                  setFreshFileId((cur) => (cur === data.messageId ? null : cur)),
                6000,
              );
              if (data.usedFallback) {
                setNotices((prev) => ({ ...prev, [data.messageId]: data.fallbackReason }));
                notify(
                  `Não consegui usar a sua IA conectada agora: ${data.fallbackReason} Gerei o arquivo com o motor da Nova desta vez.`,
                  "warn",
                );
              } else {
                notify(`Arquivo ${data.fileName} gerado — toque em Baixar arquivo na resposta.`, "ok");
              }
              void queryClient.invalidateQueries({ queryKey: ["messages", data.conversationId] });
              void queryClient.invalidateQueries({ queryKey: ["conversations"] });
              void queryClient.invalidateQueries({ queryKey: ["files"] });
              if (settings.voiceRead) speakText(data.caption, settings.voiceRate);
            },
          },
        );
        return;
      }

      const history = [
        ...messages
          .slice(-40)
          .map((m) => ({ role: m.role, content: m.content })),
        { role: "user" as const, content: text },
      ];
      // Gemini e Claude exigem que a conversa comece com o usuário.
      while (history.length > 0 && history[0]?.role !== "user") history.shift();

      chatMutation.mutate(
        {
          conversationId: activeId,
          mode: useMode,
          userName: settings.userName,
          engine: resolveEngine(),
          messages: history,
        },
        {
          onSuccess: (data) => {
            if (wasCancelled()) {
              discardLateReply(data.conversationId, data.messageId);
              return;
            }
            finishSend();
            setActiveId(data.conversationId);
            setSending(false);
            setEcho(null);
            if (useMode === "codigo") {
              setFreshCodeId(data.messageId);
              window.setTimeout(
                () =>
                  setFreshCodeId((cur) => (cur === data.messageId ? null : cur)),
                6000,
              );
            }
            if (data.usedFallback) {
              setNotices((prev) => ({ ...prev, [data.messageId]: data.fallbackReason }));
              notify(
                `Não consegui usar a sua IA conectada agora: ${data.fallbackReason} Respondi com o motor da Nova desta vez.`,
                "warn",
              );
            }
            void queryClient.invalidateQueries({ queryKey: ["messages", data.conversationId] });
            void queryClient.invalidateQueries({ queryKey: ["conversations"] });
            if ((settings.voiceRead || voiceModeRef.current) && data.text) {
              speakText(data.text, settings.voiceRate);
            }
          },
        },
      );
    },
    [
      sending,
      mode,
      activeId,
      messages,
      settings,
      resolveEngine,
      chatMutation,
      imageMutation,
      fileMutation,
      analyzeMutation,
      attachment,
      fileFormat,
      queryClient,
      notify,
      celebrate,
      discardLateReply,
    ],
  );

  useEffect(() => {
    sendRef.current = send;
  }, [send]);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send(input);
  };

  const onComposerKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter") return;
    if (settings.enterToSend && !e.shiftKey) {
      e.preventDefault();
      void send(input);
    }
  };

  /* ------------------------------------------------------------- anexo */
  const pickFile = async (file: File) => {
    const MAX = 8 * 1024 * 1024;
    if (file.size > MAX) {
      notify("Esse arquivo é grande demais (o limite é 8 MB). Tente um menor.", "warn");
      return;
    }
    try {
      if (file.type.startsWith("image/")) {
        let dataBase64: string;
        let mimeType: string;
        if (file.type === "image/png" || file.type === "image/jpeg") {
          const out = await fileToBase64(file);
          dataBase64 = out.dataBase64;
          mimeType = out.mimeType;
        } else {
          // webp/gif/etc: converte para JPEG aqui no aparelho, que é o
          // formato que o motor de visão lê.
          const bmp = await createImageBitmap(file);
          const canvas = document.createElement("canvas");
          canvas.width = bmp.width;
          canvas.height = bmp.height;
          const cx = canvas.getContext("2d");
          if (!cx) throw new Error("no-canvas");
          cx.drawImage(bmp, 0, 0);
          const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
          dataBase64 = dataUrl.split(",")[1] ?? "";
          mimeType = "image/jpeg";
        }
        setAttachment({
          name: file.name,
          mimeType,
          kind: "image",
          dataBase64,
          note: "Imagem pronta — escreva sua pergunta (ou envie direto para eu descrever e analisar).",
        });
      } else if (
        file.type === "application/pdf" ||
        file.name.toLowerCase().endsWith(".pdf")
      ) {
        const out = await fileToBase64(file);
        setAttachment({
          name: file.name,
          mimeType: "application/pdf",
          kind: "pdf",
          dataBase64: out.dataBase64,
          note: "PDF pronto — escreva sua pergunta (ou envie direto para eu resumir).",
        });
      } else {
        const raw = await file.text();
        const clipped = raw.slice(0, 80000);
        setAttachment({
          name: file.name,
          mimeType: file.type || "text/plain",
          kind: "text",
          textContent: clipped,
          note:
            raw.length > 80000
              ? "Texto pronto (analiso as primeiras páginas/trecho inicial) — escreva sua pergunta ou envie direto."
              : "Texto pronto — escreva sua pergunta (ou envie direto para eu resumir).",
        });
      }
      lastActivityRef.current = Date.now();
      setMascotAsleep(false);
      inputRef.current?.focus();
    } catch {
      notify(
        "Não consegui ler esse arquivo aqui no aparelho. Tente um PDF, um arquivo de texto ou uma imagem (PNG/JPG).",
        "error",
      );
    }
  };

  /* --------------------------------------------------------------- mic */
  const toggleMic = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      notify(
        "Seu navegador não oferece ditado por voz aqui. Você pode digitar — ou usar o microfone do teclado do aparelho.",
        "warn",
      );
      return;
    }
    const rec = new Ctor();
    rec.lang = "pt-BR";
    rec.interimResults = false;
    rec.continuous = false;
    rec.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript ?? "";
      if (!transcript) return;
      if (autoSendRef.current) {
        // Modo voz: falou, enviou — a resposta volta falada também.
        autoSendRef.current = false;
        void sendRef.current?.(transcript);
      } else {
        setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recognitionRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  };

  /* -------------------------------------------------- comparar / abrir */
  const runCompare = () => {
    const q = compareQuestion.trim();
    if (!q || compareMutation.isPending) return;
    if (!compareA || !compareB || compareA === compareB) {
      notify("Escolha dois motores diferentes para comparar.", "warn");
      return;
    }
    setCompareResult(null);
    compareMutation.mutate(
      {
        conversationId: activeId,
        question: q,
        userName: settings.userName,
        engineA: resolveEngineForKey(compareA),
        engineB: resolveEngineForKey(compareB),
      },
      {
        onSuccess: (data) => {
          setCompareResult({ a: data.a, b: data.b });
          if (data.conversationId != null) {
            setActiveId(data.conversationId);
            void queryClient.invalidateQueries({ queryKey: ["messages", data.conversationId] });
            void queryClient.invalidateQueries({ queryKey: ["conversations"] });
            celebrate("Comparação pronta — olha os dois lados!");
          } else {
            notify("Nenhum dos dois motores respondeu desta vez. Tente de novo.", "error");
          }
        },
      },
    );
  };

  const openPublication = (code: string) => {
    const clean = code.trim().toUpperCase();
    if (!clean) return;
    openPubMutation.mutate(clean, {
      onSuccess: (data) => setOpenedPub({ title: data.title, html: data.html }),
    });
  };

  const submitGalleryEdit = () => {
    if (!galleryEdit || !galleryEditText.trim() || sending) return;
    const instruction = galleryEditText.trim();
    const originalPrompt = galleryEdit.prompt;
    setGalleryEdit(null);
    setGalleryEditText("");
    setGalleryOpen(false);
    const epoch = ++sendEpochRef.current;
    activeSendRef.current = { epoch, text: "", attachment: null };
    setSending(true);
    setPendingKind("image");
    setEcho(`Editar imagem: ${instruction}`);
    editImageMutation.mutate(
      { conversationId: activeId, originalPrompt, instruction },
      {
        onSuccess: (data) => {
          if (cancelledEpochsRef.current.has(epoch)) {
            discardLateReply(data.conversationId, data.messageId);
            return;
          }
          if (activeSendRef.current?.epoch === epoch) activeSendRef.current = null;
          setActiveId(data.conversationId);
          setSending(false);
          setEcho(null);
          setFreshImageId(data.messageId);
          celebrate("Nova versão da imagem pronta!");
          void queryClient.invalidateQueries({ queryKey: ["messages", data.conversationId] });
          void queryClient.invalidateQueries({ queryKey: ["conversations"] });
          void queryClient.invalidateQueries({ queryKey: ["gallery"] });
        },
      },
    );
  };

  /* ------------------------------------------------------------- render */
  const filteredConversations = conversations.filter((c) =>
    c.title.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const activeMode = MODES.find((m) => m.id === mode) ?? MODES[0]!;
  const showWelcome = activeId == null && messages.length === 0 && !echo;

  const sidebar = (
    <div className="flex h-full w-[280px] flex-col bg-[var(--bg-soft)]">
      <div className="flex items-center gap-2 px-3 pb-1 pt-4">
        <MiniMascot size={34} animated={settings.mascotAnim} />
        <div className="min-w-0">
          <p className="font-display truncate text-base font-bold leading-tight">Nova</p>
          <p className="truncate text-xs text-[var(--dim)]">
            {engineIsApi ? `IA real · ${engineLabel}` : `${engineLabel} · motor da Nova`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          aria-label="Fechar menu lateral"
          className="ml-auto flex h-9 w-9 items-center justify-center rounded-full text-[var(--dim)] hover:bg-[var(--surface-2)] lg:hidden"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
      </div>

      <div className="px-3 pt-2">
        <button
          type="button"
          onClick={() => {
            startNewConversation();
            setSidebarOpen(false);
          }}
          className="flex w-full items-center gap-2 rounded-xl bg-[var(--accent)] px-3 py-2.5 text-sm font-bold text-white hover:bg-[var(--accent-strong)]"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
          Nova conversa
        </button>
        <label className="sr-only" htmlFor="side-search">Buscar conversas</label>
        <input
          id="side-search"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar conversas…"
          className="mt-2 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        <p className="px-1 pb-1 pt-4 text-xs font-bold uppercase tracking-wide text-[var(--dim)]">
          Modos
        </p>
        <div className="space-y-0.5">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                setMode(m.id);
                inputRef.current?.focus();
              }}
              aria-pressed={mode === m.id}
              className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium ${
                mode === m.id
                  ? "bg-[var(--accent-soft)] text-[var(--accent-strong)]"
                  : "text-[var(--text)] hover:bg-[var(--surface-2)]"
              }`}
            >
              <ModeIcon mode={m.id} />
              {m.label}
            </button>
          ))}
        </div>

        <p className="px-1 pb-1 pt-4 text-xs font-bold uppercase tracking-wide text-[var(--dim)]">
          Teste rápido
        </p>
        <div className="space-y-0.5">
          {TRY_ITEMS.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => {
                setMode(item.mode);
                setSidebarOpen(false);
                void send(item.prompt, item.mode);
              }}
              className="w-full rounded-xl px-3 py-2 text-left hover:bg-[var(--surface-2)]"
            >
              <span className="block text-sm font-medium text-[var(--text)]">{item.label}</span>
              <span className="block text-xs text-[var(--dim)]">{item.sub}</span>
            </button>
          ))}
        </div>

        <p className="px-1 pb-1 pt-4 text-xs font-bold uppercase tracking-wide text-[var(--dim)]">
          Recentes
        </p>
        {conversationsQuery.isPending ? (
          <p className="px-3 py-2 text-sm text-[var(--dim)]">Carregando…</p>
        ) : filteredConversations.length === 0 ? (
          <p className="px-3 py-2 text-sm text-[var(--dim)]">
            {search ? "Nenhuma conversa encontrada." : "Nenhuma conversa ainda. Comece uma!"}
          </p>
        ) : (
          <ul className="space-y-0.5">
            {filteredConversations.map((c) => (
              <li key={c.id} className="group relative">
                <button
                  type="button"
                  onClick={() => {
                    setActiveId(c.id);
                    setSidebarOpen(false);
                  }}
                  aria-current={c.id === activeId ? "true" : undefined}
                  className={`w-full truncate rounded-xl px-3 py-2 pr-9 text-left text-sm ${
                    c.id === activeId
                      ? "bg-[var(--surface)] font-semibold text-[var(--text)] shadow-sm"
                      : "text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                  }`}
                >
                  {c.title}
                </button>
                <button
                  type="button"
                  onClick={() => deleteMutation.mutate(c.id)}
                  aria-label={`Apagar conversa ${c.title}`}
                  className="absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--danger)]"
                  style={{ minHeight: 28 }}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="border-t border-[var(--border)] px-3 py-2">
        <SidebarLink label="Meus arquivos" onClick={() => setFilesOpen(true)} />
        <SidebarLink label="Galeria de imagens" onClick={() => setGalleryOpen(true)} />
        <SidebarLink label="Projetos publicados" onClick={() => setPublicationsOpen(true)} />
        <SidebarLink label="Exportar conversa" onClick={exportConversation} />
        <SidebarLink label="Conectar minha IA (API)" onClick={() => onOpenSettings("api")} />
        <SidebarLink label="Configurações" onClick={() => onOpenSettings("geral")} />
        <SidebarLink label="Voltar à apresentação" onClick={onBackHome} />
        <div className="mt-1 flex items-center gap-2.5 rounded-xl px-2 py-2">
          <span className="font-display flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--teal)] text-sm font-bold text-white">
            {(settings.userName.trim()[0] ?? "V").toUpperCase()}
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold leading-tight">
              {settings.userName.trim() || "Você"}
            </p>
            <p className="truncate text-xs text-[var(--dim)]">
              Respondendo agora: {engineIsApi ? connectionShort(activeConnection!) : engineLabel}
            </p>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div
      className="flex h-dvh bg-[var(--bg)] text-[var(--text)]"
      onPointerDown={() => {
        lastActivityRef.current = Date.now();
        if (mascotAsleep) setMascotAsleep(false);
      }}
    >
      {/* Sidebar: fixa no desktop, gaveta no celular */}
      <div className="hidden shrink-0 border-r border-[var(--border)] lg:block">{sidebar}</div>
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            aria-label="Fechar menu lateral"
            className="absolute inset-0 bg-black/45"
            onClick={() => setSidebarOpen(false)}
          />
          <div className="absolute inset-y-0 left-0 shadow-2xl">{sidebar}</div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Topo do chat */}
        <header className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 pt-safe sm:px-4">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Abrir menu lateral"
            className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--dim)] hover:bg-[var(--surface-2)] lg:hidden"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
          </button>
          <MiniMascot size={30} animated={settings.mascotAnim} />
          <div className="min-w-0 flex-1">
            <label className="sr-only" htmlFor="engine-select">
              Escolher quem responde: modelo da Nova ou IA conectada
            </label>
            <select
              id="engine-select"
              value={engineKey}
              onChange={(e) => onSelectEngine(e.target.value)}
              className="w-full max-w-[340px] truncate rounded-lg bg-transparent py-1 text-[15px] font-semibold text-[var(--text)] outline-none focus:bg-[var(--surface-2)]"
              style={{ minHeight: 32 }}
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
                        {c.status === "ok" ? " ✓" : c.status === "error" ? " (erro)" : ""}
                      </option>
                    ))}
                </optgroup>
              )}
            </select>
            <p className="truncate text-xs text-[var(--dim)]">
              {engineIsApi
                ? activeConnection?.status === "ok"
                  ? "IA real conectada — respondendo pela sua chave, via servidor da Nova"
                  : activeConnection?.status === "error"
                    ? "IA conectada com erro — confira em Configurações → Chave de API"
                    : "IA conectada — o teste acontece na primeira chamada"
                : "Motor da Nova no servidor — nenhuma chave necessária"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenSettings("api")}
            className="hidden shrink-0 rounded-full border border-[var(--teal)] px-3.5 py-2 text-[13px] font-semibold text-[var(--teal)] hover:bg-[var(--teal-soft)] sm:block"
          >
            Minha IA (API)
          </button>
          <button
            type="button"
            onClick={startNewConversation}
            aria-label="Nova conversa"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--dim)] hover:bg-[var(--surface-2)]"
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
          </button>
        </header>

        {/* Mensagens */}
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
          <div
            className="mx-auto w-full max-w-3xl px-4 py-6"
            style={{ "--chat-scale": settings.fontScale } as React.CSSProperties}
          >
            {showWelcome ? (
              <div className="flex flex-col items-center pt-4 text-center">
                <Mascot
                  size={150}
                  animated={settings.mascotAnim}
                  thinking={false}
                  mood={mascotAsleep ? "sleep" : "idle"}
                  withBubble
                  onPoke={() => {
                    lastActivityRef.current = Date.now();
                    setMascotAsleep(false);
                  }}
                />
                <h2 className="font-display mt-3 text-2xl font-bold">
                  {settings.userName.trim()
                    ? `Oi, ${settings.userName.trim()}! Como posso ajudar?`
                    : "Oi! Como posso ajudar?"}
                </h2>
                <p className="mt-1.5 max-w-md text-sm leading-relaxed text-[var(--dim)]">
                  Estou no modo <strong className="text-[var(--text)]">{activeMode.label}</strong> —{" "}
                  {activeMode.hint}. Quem responde é{" "}
                  <strong className="text-[var(--text)]">{engineLabel}</strong>.
                </p>
                {settings.showSuggestions && (
                  <div className="mt-6 flex w-full max-w-lg flex-col gap-2">
                    {SUGGESTIONS[mode].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => void send(s)}
                        className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-left text-sm font-medium text-[var(--text)] hover:border-[var(--accent)]"
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-5">
                {messages.map((m) => (
                  <MessageBubble
                    key={m.id}
                    message={m}
                    notice={notices[m.id]}
                    voiceRate={settings.voiceRate}
                    mascotAnimated={settings.mascotAnim}
                    freshImage={m.id === freshImageId}
                    freshFile={m.id === freshFileId}
                    freshCode={m.id === freshCodeId}
                    conversationId={activeId}
                    onRegenerateProject={() =>
                      void send(
                        "O projeto acima chegou cortado no meio do código e não funciona. Gera ele de novo, COMPLETO e funcionando, do começo ao fim, em um único bloco ```html.",
                        "codigo",
                      )
                    }
                    onElementEdit={(req) =>
                      void send(
                        `No projeto atual, altere SOMENTE este elemento: <${req.element.tag}>${req.element.text ? ` com o texto "${req.element.text}"` : ""} (caminho: ${req.element.path}). Mudança pedida: ${req.instruction}. Mantenha todo o resto do projeto igual e devolva o arquivo HTML COMPLETO e atualizado em um único bloco \`\`\`html.`,
                        "codigo",
                      )
                    }
                    onPublished={(code) =>
                      celebrate(`Site publicado na Nova! Código ${code} — ele está em Projetos publicados.`)
                    }
                    onViewImage={(url, alt) => setViewerImage({ url, alt })}
                    onImageEdited={(convId, msgId) => {
                      setActiveId(convId);
                      setFreshImageId(msgId);
                      celebrate("Nova versão da imagem pronta!");
                      void queryClient.invalidateQueries({ queryKey: ["messages", convId] });
                      void queryClient.invalidateQueries({ queryKey: ["conversations"] });
                    }}
                  />
                ))}
                {echo && (
                  <div className="flex justify-end">
                    <div className="max-w-[85%] rounded-3xl rounded-br-md bg-[var(--accent)] px-4 py-3 text-white opacity-80">
                      <p className="whitespace-pre-wrap text-[15px] leading-relaxed">{echo}</p>
                    </div>
                  </div>
                )}
                {sending && pendingKind === "image" ? (
                  <div className="flex items-start gap-2.5">
                    <MiniMascot size={30} animated />
                    <ImageGeneratingCard />
                  </div>
                ) : sending && pendingKind === "file" ? (
                  <div className="flex items-start gap-2.5">
                    <MiniMascot size={30} animated />
                    <FileGeneratingCard format={fileFormat} />
                  </div>
                ) : sending && pendingKind === "code" ? (
                  <div className="flex items-start gap-2.5">
                    <MiniMascot size={30} animated />
                    <CodeGeneratingCard />
                  </div>
                ) : sending ? (
                  <div className="flex items-start gap-2.5">
                    <MiniMascot size={30} animated />
                    <div className="flex items-center gap-1.5 rounded-3xl rounded-bl-md border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5" aria-label="A Nova está respondendo">
                      <span className="typing-dot h-2 w-2 rounded-full bg-[var(--dim)]" />
                      <span className="typing-dot h-2 w-2 rounded-full bg-[var(--dim)]" />
                      <span className="typing-dot h-2 w-2 rounded-full bg-[var(--dim)]" />
                      <span className="ml-2 text-[13px] text-[var(--dim)]">
                        {`${engineLabel} está respondendo…`}
                      </span>
                    </div>
                  </div>
                ) : null}
                {sending && (
                  <div className="flex pl-[42px]">
                    <button
                      type="button"
                      onClick={cancelSend}
                      aria-label="Cancelar envio e interromper a resposta da Nova"
                      className="flex items-center gap-2 rounded-full border border-[var(--danger)] px-4 py-2 text-[13px] font-bold text-[var(--danger)] hover:bg-[var(--danger)] hover:text-white"
                      style={{ minHeight: 36 }}
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="4" y="4" width="16" height="16" rx="3" /></svg>
                      Interromper resposta
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Composer */}
        <div className="border-t border-[var(--border)] bg-[var(--surface)] px-3 pb-safe pt-2 sm:px-4">
          <div className="mx-auto w-full max-w-3xl">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.txt,.md,.csv,.json,.html,.xml,.log,.js,.ts,.py,image/*"
              className="hidden"
              aria-label="Escolher arquivo para anexar e analisar"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void pickFile(f);
              }}
            />
            {mode === "video" && (
              <div className="mb-2 rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--dim)]" role="note">
                {(() => {
                  const videoConn = connections.find(
                    (c) => c.enabled && looksLikeVideoModel(c.model),
                  );
                  return videoConn ? (
                    <>
                      <strong className="text-[var(--text)]">Modo vídeo (prévia).</strong>{" "}
                      Sua conexão {connectionShort(videoConn)} parece ser de um provedor de
                      vídeo, mas a geração de vídeo de verdade por ela ainda não está
                      ligada nesta versão — por enquanto a Nova entrega o roteiro, o
                      storyboard cena a cena e o prompt de vídeo prontos para usar.
                    </>
                  ) : (
                    <>
                      <strong className="text-[var(--text)]">Modo vídeo (prévia).</strong>{" "}
                      A Nova monta o roteiro, o storyboard cena a cena e o prompt de vídeo
                      prontos. Vídeo de verdade entra quando um provedor de vídeo
                      compatível (Veo, Sora, Kling…) estiver conectado em Configurações →
                      Chave de API.
                    </>
                  );
                })()}
              </div>
            )}
            <form
              onSubmit={onSubmit}
              className="relative rounded-3xl border border-[var(--border)] bg-[var(--bg)] px-2 pb-2 pt-1.5 focus-within:border-[var(--accent)]"
            >
              {/* Seletor de modo dentro da barra de escrever */}
              <div
                role="group"
                aria-label="Escolher o que a Nova vai fazer: conversar, programar, criar imagem, vídeo, automatizar ou gerar arquivo"
                className="flex flex-wrap gap-1.5 border-b border-[var(--border)] px-1 pb-2 pt-0.5"
              >
                {MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setMode(m.id);
                      inputRef.current?.focus();
                    }}
                    aria-pressed={mode === m.id}
                    title={m.hint}
                    className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-semibold ${
                      mode === m.id
                        ? "bg-[var(--accent)] text-white"
                        : "bg-[var(--surface-2)] text-[var(--dim)] hover:text-[var(--text)]"
                    }`}
                    style={{ minHeight: 32 }}
                  >
                    <ModeIcon mode={m.id} size={15} />
                    {m.label}
                  </button>
                ))}
              </div>
              {attachment && (
                <div className="flex items-center gap-2 border-b border-[var(--border)] px-1 py-2">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--teal-soft)] text-[var(--teal)]">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m21.4 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold text-[var(--text)]" title={attachment.name}>
                      {attachment.name}
                    </p>
                    <p className="text-xs leading-snug text-[var(--dim)]">{attachment.note}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAttachment(null)}
                    aria-label={`Remover arquivo anexado ${attachment.name}`}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
                  </button>
                </div>
              )}
              {mode === "arquivo" && (
                <div
                  role="group"
                  aria-label="Escolher o formato do arquivo para baixar"
                  className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border)] px-1 py-2"
                >
                  <span className="text-xs font-semibold text-[var(--dim)]">Formato:</span>
                  {FILE_FORMAT_LIST.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFileFormat(f.id)}
                      aria-pressed={fileFormat === f.id}
                      title={f.hint}
                      className={`rounded-full px-3 py-1.5 text-[12px] font-bold ${
                        fileFormat === f.id
                          ? "bg-[var(--teal)] text-white"
                          : "bg-[var(--surface-2)] text-[var(--dim)] hover:text-[var(--text)]"
                      }`}
                      style={{ minHeight: 28 }}
                    >
                      {f.label}
                    </button>
                  ))}
                  <span className="w-full text-xs text-[var(--dim)] sm:w-auto">
                    {FILE_FORMATS[fileFormat].hint} — depois é só tocar em Baixar arquivo.
                  </span>
                </div>
              )}
              <div className="flex items-end gap-1.5 pt-1.5">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setPlusOpen((v) => !v)}
                  aria-label="Abrir menu rápido"
                  aria-expanded={plusOpen}
                  className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
                </button>
                {plusOpen && (
                  <>
                    <button
                      type="button"
                      aria-label="Fechar menu rápido"
                      className="fixed inset-0 z-10 cursor-default"
                      onClick={() => setPlusOpen(false)}
                    />
                    <div className="absolute bottom-12 left-0 z-20 w-64 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-xl">
                      <button
                        type="button"
                        onClick={() => {
                          setPlusOpen(false);
                          setMode("arquivo");
                          inputRef.current?.focus();
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium text-[var(--text)] hover:bg-[var(--surface-2)]"
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6M9 13h6M9 17h6" /></svg>
                        Gerar arquivo para baixar
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPlusOpen(false);
                          fileInputRef.current?.click();
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium text-[var(--text)] hover:bg-[var(--surface-2)]"
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m21.4 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>
                        Anexar arquivo para analisar
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPlusOpen(false);
                          setFilesOpen(true);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium text-[var(--text)] hover:bg-[var(--surface-2)]"
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" /></svg>
                        Meus arquivos gerados
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPlusOpen(false);
                          onOpenSettings("api");
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium text-[var(--teal)] hover:bg-[var(--teal-soft)]"
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L19 3.5m-3.5 3.5L18 9.5" /></svg>
                        Conectar minha IA (API)
                      </button>
                    </div>
                  </>
                )}
              </div>
              <label className="sr-only" htmlFor="composer-input">
                Mensagem para a Nova
              </label>
              <textarea
                id="composer-input"
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={onComposerKey}
                rows={1}
                {...FIELDS.generateImage.prompt}
                placeholder={
                  mode === "imagem"
                    ? "Descreva a imagem que você quer criar…"
                    : mode === "codigo"
                      ? "Descreva o que você quer programar…"
                      : mode === "video"
                        ? "Descreva o vídeo: roteiro, cenas, prompt…"
                        : mode === "arquivo"
                          ? "Descreva o arquivo que você quer gerar e baixar…"
                          : mode === "automacao"
                            ? "Descreva a tarefa ou processo para automatizar…"
                            : "Mensagem para a Nova…"
                }
                className="max-h-40 min-w-0 flex-1 resize-none bg-transparent px-1 py-2 text-[15px] text-[var(--text)] outline-none placeholder:text-[var(--dim)]"
              />
              <button
                type="button"
                onClick={() => {
                  if (voiceMode && !listening) autoSendRef.current = true;
                  toggleMic();
                }}
                aria-label={listening ? "Parar ditado por voz" : "Falar em vez de digitar"}
                aria-pressed={listening}
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                  listening
                    ? "bg-[var(--danger)] text-white"
                    : "text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                }`}
              >
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v3" /></svg>
              </button>
              {sending ? (
                <button
                  type="button"
                  onClick={cancelSend}
                  aria-label="Cancelar envio e interromper a resposta da Nova"
                  title="Cancelar envio"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--danger)] text-white hover:opacity-90"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden><rect x="4" y="4" width="16" height="16" rx="3" /></svg>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!input.trim() && !attachment}
                  aria-label="Enviar mensagem"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-white hover:bg-[var(--accent-strong)] disabled:opacity-40"
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m22 2-7 20-4-9-9-4Z" /><path d="M22 2 11 13" /></svg>
                </button>
              )}
              </div>
              {/* Ferramentas da conversa: anexar, comparar, voz */}
              <div className="flex flex-wrap items-center gap-1.5 px-1 pt-2" role="group" aria-label="Ferramentas da conversa">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--dim)] hover:text-[var(--text)]"
                  style={{ minHeight: 30 }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m21.4 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>
                  Anexar arquivo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCompareA(engineKey);
                    const other =
                      engineOptions.find((o) => o.key !== engineKey)?.key ??
                      "builtin:pro";
                    setCompareB(other === engineKey ? "builtin:flash" : other);
                    setCompareQuestion(input);
                    setCompareResult(null);
                    setCompareOpen(true);
                  }}
                  className="flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--dim)] hover:text-[var(--text)]"
                  style={{ minHeight: 30 }}
                >
                  Comparar IAs
                </button>
                <button
                  type="button"
                  aria-pressed={voiceMode}
                  onClick={() => {
                    const next = !voiceMode;
                    setVoiceMode(next);
                    voiceModeRef.current = next;
                    if (next) {
                      notify(
                        "Modo voz ligado: toque no microfone, fale a pergunta — ela é enviada sozinha e a Nova responde falando.",
                        "ok",
                      );
                    } else {
                      stopSpeaking();
                    }
                  }}
                  className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-semibold ${
                    voiceMode
                      ? "bg-[var(--teal)] text-white"
                      : "bg-[var(--surface-2)] text-[var(--dim)] hover:text-[var(--text)]"
                  }`}
                  style={{ minHeight: 30 }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v3" /></svg>
                  Modo voz {voiceMode ? "ligado" : ""}
                </button>
                {voiceMode && (
                  <button
                    type="button"
                    onClick={() => stopSpeaking()}
                    className="rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--dim)] hover:text-[var(--text)]"
                    style={{ minHeight: 30 }}
                  >
                    Parar a fala
                  </button>
                )}
                {voiceMode && (
                  <span className="text-xs text-[var(--dim)]">
                    Fale pelo microfone: a pergunta envia sozinha e a resposta é lida em voz alta.
                  </span>
                )}
              </div>
            </form>
            <p className="py-1.5 text-center text-xs text-[var(--dim)]">
              {engineIsApi
                ? `Respondendo com ${engineLabel} pela sua chave, via servidor da Nova.`
                : "A Nova pode cometer erros — confira o que for importante."}
            </p>
          </div>
        </div>
      </div>

      {/* Galeria */}
      {galleryOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Galeria de imagens"
          onClick={(e) => {
            if (e.target === e.currentTarget) setGalleryOpen(false);
          }}
        >
          <div className="max-h-[90dvh] w-full max-w-3xl overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-5 shadow-2xl sm:rounded-3xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-xl font-bold">Galeria</h2>
              <button
                type="button"
                onClick={() => setGalleryOpen(false)}
                aria-label="Fechar galeria"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--dim)] hover:bg-[var(--surface-2)]"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
              </button>
            </div>
            {galleryQuery.isPending ? (
              <p className="text-sm text-[var(--dim)]">Carregando imagens…</p>
            ) : (galleryQuery.data?.images.length ?? 0) === 0 ? (
              <p className="text-sm leading-relaxed text-[var(--dim)]">
                Nenhuma imagem ainda. Abra o modo <strong>Criar imagem</strong> e
                descreva uma cena — a Nova gera e ela aparece aqui.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {galleryQuery.data?.images.map((img) => (
                  <figure key={img.id} className="overflow-hidden rounded-2xl border border-[var(--border)]">
                    <button
                      type="button"
                      onClick={() => setViewerImage({ url: img.url, alt: img.prompt })}
                      aria-label={`Ampliar imagem: ${img.prompt}`}
                      className="block w-full cursor-zoom-in p-0"
                    >
                      <img src={img.url} alt={img.prompt} className="aspect-square w-full object-cover" loading="lazy" />
                    </button>
                    <figcaption className="px-2.5 py-2">
                      <span className="block truncate text-xs text-[var(--dim)]" title={img.prompt}>
                        {img.prompt}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setGalleryOpen(false);
                          setGalleryEdit({ prompt: img.prompt });
                          setGalleryEditText("");
                        }}
                        aria-label={`Editar imagem: ${img.prompt}`}
                        className="mt-1.5 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-bold text-[var(--accent-strong)] hover:bg-[var(--accent)] hover:text-white"
                        style={{ minHeight: 26 }}
                      >
                        Editar imagem
                      </button>
                    </figcaption>
                  </figure>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Imagem ampliada com zoom (chat e galeria abrem aqui) */}
      {viewerImage && (
        <ImageLightbox
          url={viewerImage.url}
          alt={viewerImage.alt}
          onClose={() => setViewerImage(null)}
        />
      )}

      {/* Meus arquivos */}
      {filesOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Meus arquivos gerados"
          onClick={(e) => {
            if (e.target === e.currentTarget) setFilesOpen(false);
          }}
        >
          <div className="max-h-[90dvh] w-full max-w-3xl overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-5 shadow-2xl sm:rounded-3xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-xl font-bold">Meus arquivos</h2>
              <button
                type="button"
                onClick={() => setFilesOpen(false)}
                aria-label="Fechar meus arquivos"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--dim)] hover:bg-[var(--surface-2)]"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
              </button>
            </div>
            {filesQuery.isPending ? (
              <p className="text-sm text-[var(--dim)]">Carregando arquivos…</p>
            ) : (filesQuery.data?.files.length ?? 0) === 0 ? (
              <div className="text-sm leading-relaxed text-[var(--dim)]">
                <p>
                  Nenhum arquivo ainda. Abra o modo <strong className="text-[var(--text)]">Gerar arquivo</strong>,
                  escolha o formato (Texto, Markdown, PDF, Word, HTML, CSV ou JSON) — ou peça o formato no próprio pedido, como “um currículo em PDF” — e a Nova gera o arquivo para baixar.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setFilesOpen(false);
                    setMode("arquivo");
                    inputRef.current?.focus();
                  }}
                  className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-white hover:bg-[var(--accent-strong)]"
                >
                  Gerar meu primeiro arquivo
                </button>
              </div>
            ) : (
              <ul className="space-y-2">
                {filesQuery.data?.files.map((f) => (
                  <li key={f.id} className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-4 py-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--teal-soft)] text-[var(--teal)]">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6M9 13h6M9 17h6" /></svg>
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-[var(--text)]" title={f.fileName}>{f.fileName}</p>
                      <p className="truncate text-xs text-[var(--dim)]" title={f.prompt}>
                        {f.prompt} · {new Date(f.createdAt).toLocaleDateString("pt-BR")}
                      </p>
                    </div>
                    <a
                      href={f.url}
                      download={f.fileName}
                      aria-label={`Baixar arquivo ${f.fileName}`}
                      className="shrink-0 rounded-full bg-[var(--accent)] px-4 py-2 text-[13px] font-bold text-white hover:bg-[var(--accent-strong)]"
                      style={{ minHeight: 36 }}
                    >
                      Baixar
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Comparar IAs: a mesma pergunta para dois motores, lado a lado */}
      {compareOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Comparar IAs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCompareOpen(false);
          }}
        >
          <div className="max-h-[92dvh] w-full max-w-4xl overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-5 shadow-2xl sm:rounded-3xl">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-xl font-bold">Comparar IAs</h2>
              <button
                type="button"
                onClick={() => setCompareOpen(false)}
                aria-label="Fechar comparação"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--dim)] hover:bg-[var(--surface-2)]"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
              </button>
            </div>
            <p className="text-sm leading-relaxed text-[var(--dim)]">
              A mesma pergunta vai para os dois motores ao mesmo tempo — e a
              comparação fica salva na conversa.
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <div>
                <label className="text-xs font-bold uppercase tracking-wide text-[var(--dim)]" htmlFor="compare-a">
                  Motor A
                </label>
                <select
                  id="compare-a"
                  value={compareA}
                  onChange={(e) => setCompareA(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                >
                  {engineOptions.map((o) => (
                    <option key={o.key} value={o.key}>{o.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-bold uppercase tracking-wide text-[var(--dim)]" htmlFor="compare-b">
                  Motor B
                </label>
                <select
                  id="compare-b"
                  value={compareB}
                  onChange={(e) => setCompareB(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
                >
                  {engineOptions.map((o) => (
                    <option key={o.key} value={o.key}>{o.label}</option>
                  ))}
                </select>
              </div>
            </div>
            <label className="mt-3 block text-xs font-bold uppercase tracking-wide text-[var(--dim)]" htmlFor="compare-q">
              Pergunta para os dois
            </label>
            <textarea
              id="compare-q"
              value={compareQuestion}
              onChange={(e) => setCompareQuestion(e.target.value)}
              rows={3}
              {...FIELDS.compareReplies.question}
              placeholder="Escreva a pergunta que os dois vão responder…"
              className="mt-1 w-full resize-none rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
            />
            <button
              type="button"
              onClick={runCompare}
              disabled={compareMutation.isPending || !compareQuestion.trim()}
              className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-white hover:bg-[var(--accent-strong)] disabled:opacity-50"
            >
              {compareMutation.isPending ? "Perguntando aos dois…" : "Perguntar aos dois"}
            </button>
            {compareResult && (
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                {[compareResult.a, compareResult.b].map((side, i) => (
                  <div key={i} className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4">
                    <p className="mb-2 text-sm font-bold text-[var(--teal)]">{side.label}</p>
                    {side.error && !side.text ? (
                      <p className="text-sm leading-relaxed text-[var(--danger)]">
                        Não respondeu desta vez: {side.error}
                      </p>
                    ) : (
                      <div className="msg-body text-sm">
                        <Markdown text={side.text} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Projetos publicados dentro da Nova */}
      {publicationsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Projetos publicados"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setPublicationsOpen(false);
              setOpenedPub(null);
            }
          }}
        >
          <div className="flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-3xl bg-[var(--surface)] p-5 shadow-2xl sm:rounded-3xl">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-xl font-bold">Projetos publicados</h2>
              <button
                type="button"
                onClick={() => {
                  setPublicationsOpen(false);
                  setOpenedPub(null);
                }}
                aria-label="Fechar projetos publicados"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--dim)] hover:bg-[var(--surface-2)]"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
              </button>
            </div>
            {openedPub ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="mb-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setOpenedPub(null)}
                    className="rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-[13px] font-semibold text-[var(--dim)] hover:text-[var(--text)]"
                    style={{ minHeight: 30 }}
                  >
                    ← Voltar à lista
                  </button>
                  <p className="min-w-0 flex-1 truncate text-sm font-bold">{openedPub.title}</p>
                </div>
                <iframe
                  title={`Projeto publicado: ${openedPub.title}`}
                  sandbox="allow-scripts allow-forms allow-popups allow-modals"
                  srcDoc={openedPub.html}
                  className="min-h-[50dvh] w-full flex-1 rounded-2xl border border-[var(--border)] bg-white"
                />
              </div>
            ) : (
              <div className="min-h-0 overflow-y-auto">
                <p className="text-sm leading-relaxed text-[var(--dim)]">
                  Sites publicados de dentro de um Projeto ao vivo, com o botão{" "}
                  <strong className="text-[var(--text)]">Publicar</strong>. Eles moram aqui
                  dentro da Nova — não é um link público da internet. Tem um código?
                  Digite para abrir:
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <label className="sr-only" htmlFor="pub-code">Código do projeto publicado</label>
                  <input
                    id="pub-code"
                    type="text"
                    value={pubCodeInput}
                    onChange={(e) => setPubCodeInput(e.target.value.toUpperCase())}
                    placeholder="Ex.: K7QX2M"
                    {...FIELDS.getPublication.code}
                    className="w-44 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 font-mono text-sm uppercase tracking-widest text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  />
                  <button
                    type="button"
                    onClick={() => openPublication(pubCodeInput)}
                    disabled={openPubMutation.isPending || !pubCodeInput.trim()}
                    className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white hover:bg-[var(--accent-strong)] disabled:opacity-50"
                  >
                    {openPubMutation.isPending ? "Abrindo…" : "Abrir pelo código"}
                  </button>
                </div>
                {publicationsQuery.isPending ? (
                  <p className="mt-4 text-sm text-[var(--dim)]">Carregando projetos…</p>
                ) : (publicationsQuery.data?.publications.length ?? 0) === 0 ? (
                  <p className="mt-4 text-sm leading-relaxed text-[var(--dim)]">
                    Nenhum projeto publicado ainda. Gere um site no modo{" "}
                    <strong className="text-[var(--text)]">Programar</strong> e toque em{" "}
                    <strong className="text-[var(--text)]">Publicar</strong> no cartão do
                    Projeto ao vivo.
                  </p>
                ) : (
                  <ul className="mt-4 space-y-2">
                    {publicationsQuery.data?.publications.map((p) => (
                      <li key={p.id} className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-4 py-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-[var(--text)]" title={p.title}>{p.title}</p>
                          <p className="text-xs text-[var(--dim)]">
                            Código <span className="font-mono font-bold tracking-widest">{p.code}</span> ·{" "}
                            {new Date(p.createdAt).toLocaleDateString("pt-BR")}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => openPublication(p.code)}
                          className="shrink-0 rounded-full bg-[var(--accent)] px-4 py-2 text-[13px] font-bold text-white hover:bg-[var(--accent-strong)]"
                          style={{ minHeight: 36 }}
                        >
                          Abrir site
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Editar imagem da galeria */}
      {galleryEdit && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Editar imagem"
          onClick={(e) => {
            if (e.target === e.currentTarget) setGalleryEdit(null);
          }}
        >
          <div className="w-full max-w-lg rounded-t-3xl bg-[var(--surface)] p-5 shadow-2xl sm:rounded-3xl">
            <h2 className="font-display text-xl font-bold">Editar imagem</h2>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              A Nova cria uma <strong className="text-[var(--text)]">nova versão</strong> da
              imagem “{galleryEdit.prompt}” com o ajuste que você pedir — a original
              continua na galeria.
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {["Mudar as cores para tons de azul", "Outro estilo: aquarela", "Mais detalhes e luz do pôr do sol", "Adicionar o texto “Nova” no canto"].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setGalleryEditText(chip)}
                  className="rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--dim)] hover:text-[var(--text)]"
                  style={{ minHeight: 30 }}
                >
                  {chip}
                </button>
              ))}
            </div>
            <label className="sr-only" htmlFor="gallery-edit-text">O que mudar na imagem</label>
            <input
              id="gallery-edit-text"
              type="text"
              value={galleryEditText}
              onChange={(e) => setGalleryEditText(e.target.value)}
              {...FIELDS.editImage.instruction}
              placeholder="Ex.: mudar a cor do céu para rosa…"
              className="mt-3 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setGalleryEdit(null)}
                className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-semibold text-[var(--dim)] hover:text-[var(--text)]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={submitGalleryEdit}
                disabled={!galleryEditText.trim() || sending}
                className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white hover:bg-[var(--accent-strong)] disabled:opacity-50"
              >
                Criar nova versão
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reação da mascote: comemora quando algo fica pronto */}
      {reaction && (
        <div
          key={reaction.id}
          role="status"
          className="fixed bottom-28 left-3 z-40 flex max-w-[80vw] items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] py-2 pl-2 pr-3.5 shadow-xl sm:bottom-24"
        >
          <MiniMascot size={34} animated={settings.mascotAnim} mood="celebrate" />
          <p className="text-[13px] font-semibold leading-snug text-[var(--text)]">{reaction.text}</p>
        </div>
      )}
    </div>
  );
}

function SidebarLink({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full rounded-xl px-3 py-2 text-left text-sm font-medium text-[var(--text)] hover:bg-[var(--surface-2)]"
    >
      {label}
    </button>
  );
}

/* Quadro de "criando imagem" no estilo do ChatGPT: texto de fase acima
   ("Criando imagem", "Fazendo um esboço"…), um quadrado com grade de
   pontinhos pulsando em onda, brilho âmbar passeando por trás e um selo
   com a porcentagem subindo até a imagem ficar pronta. A porcentagem é
   uma estimativa visual do andamento — a geração real não informa
   progresso — e para antes dos 100% até a imagem chegar de verdade. */
const IMAGE_PHASES = [
  "Criando imagem",
  "Fazendo um esboço",
  "Ajustando luz e cores",
  "Refinando os detalhes",
  "Dando os toques finais",
];
const IMG_GRID = 16;

function ImageGeneratingCard() {
  const [progress, setProgress] = useState(3);
  useEffect(() => {
    const t = window.setInterval(() => {
      setProgress((p) => Math.min(97, p + (97 - p) * 0.016 + Math.random() * 0.45));
    }, 130);
    return () => window.clearInterval(t);
  }, []);
  const phase =
    progress < 22 ? 0 : progress < 45 ? 1 : progress < 68 ? 2 : progress < 87 ? 3 : 4;
  const dots = useMemo(() => {
    const arr: Array<{ delay: number; dur: number; tone: string }> = [];
    for (let y = 0; y < IMG_GRID; y++) {
      for (let x = 0; x < IMG_GRID; x++) {
        const seed = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
        const frac = seed - Math.floor(seed);
        arr.push({
          delay: -((x + y) * 0.11 + frac * 0.6),
          dur: 2.1 + frac * 1.3,
          tone:
            frac > 0.93
              ? "bg-[var(--teal)]"
              : frac > 0.84
                ? "bg-[var(--accent)]"
                : "bg-[var(--dim)]",
        });
      }
    }
    return arr;
  }, []);
  return (
    <div className="min-w-0 flex-1" role="status" aria-label="A Nova está criando a imagem">
      <p
        key={phase}
        className="img-status-in mb-2.5 text-[15px] font-medium text-[var(--text)]"
        aria-live="polite"
      >
        {IMAGE_PHASES[phase]}
        <span aria-hidden>…</span>
      </p>
      <div
        className="relative w-full max-w-md overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface-2)]"
        style={{ aspectRatio: "1 / 1" }}
      >
        <div className="img-glow" aria-hidden />
        <div
          className="absolute inset-0 grid items-center justify-items-center p-7 [mask-image:radial-gradient(ellipse_at_center,black_52%,transparent_76%)]"
          style={{
            gridTemplateColumns: `repeat(${IMG_GRID}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${IMG_GRID}, minmax(0, 1fr))`,
          }}
          aria-hidden
        >
          {dots.map((d, i) => (
            <span
              key={i}
              className={`img-dot h-1 w-1 rounded-full ${d.tone}`}
              style={{ animationDelay: `${d.delay}s`, animationDuration: `${d.dur}s` }}
            />
          ))}
        </div>
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-black/65 px-3 py-1 text-[13px] font-semibold tabular-nums text-white">
          {Math.floor(progress)}%
        </div>
      </div>
    </div>
  );
}

/* Cartão de "criando arquivo": uma folha de papel com a ponta dobrada que
   vai se escrevendo sozinha enquanto o arquivo é gerado — o texto de fase
   troca em cima ("Criando o arquivo", "Escrevendo o conteúdo"…), as linhas
   do documento nascem uma a uma com um cursor âmbar piscando no fim da
   linha atual, e o selo de porcentagem sobe até o arquivo ficar pronto.
   O visual muda com o formato: planilha (CSV) preenche células de uma
   grade, dados/código (JSON, HTML) escrevem linhas recuadas, e documento
   (PDF, Word, texto, Markdown) escreve título e parágrafos. Como na
   imagem, a porcentagem é uma estimativa visual — a geração real não
   informa progresso — e para antes dos 100% até o arquivo chegar. */
const FILE_PHASES: Record<"doc" | "table" | "code", string[]> = {
  doc: [
    "Criando o arquivo",
    "Escrevendo o conteúdo",
    "Organizando as páginas",
    "Caprichando na formatação",
    "Preparando o download",
  ],
  table: [
    "Criando o arquivo",
    "Montando a planilha",
    "Preenchendo as linhas",
    "Conferindo as colunas",
    "Preparando o download",
  ],
  code: [
    "Criando o arquivo",
    "Estruturando os dados",
    "Escrevendo linha a linha",
    "Conferindo a sintaxe",
    "Preparando o download",
  ],
};

const DOC_LINES: Array<{ w: string; start: number; tone: "title" | "sub" | "body"; gap?: boolean }> = [
  { w: "46%", start: 4, tone: "title" },
  { w: "88%", start: 13, tone: "body" },
  { w: "96%", start: 21, tone: "body" },
  { w: "72%", start: 29, tone: "body" },
  { w: "90%", start: 38, tone: "body" },
  { w: "64%", start: 47, tone: "body" },
  { w: "34%", start: 57, tone: "sub", gap: true },
  { w: "92%", start: 65, tone: "body" },
  { w: "84%", start: 74, tone: "body" },
  { w: "52%", start: 83, tone: "body" },
];

const CODE_LINES: Array<{ w: string; start: number; indent: number }> = [
  { w: "16%", start: 4, indent: 0 },
  { w: "52%", start: 13, indent: 1 },
  { w: "44%", start: 22, indent: 1 },
  { w: "58%", start: 31, indent: 2 },
  { w: "38%", start: 41, indent: 1 },
  { w: "48%", start: 51, indent: 1 },
  { w: "30%", start: 61, indent: 2 },
  { w: "42%", start: 71, indent: 1 },
  { w: "36%", start: 80, indent: 1 },
  { w: "14%", start: 88, indent: 0 },
];

const TABLE_COLS = 4;
const TABLE_ROWS = 5;

function FileGeneratingCard({ format }: { format: FileFormatId }) {
  const kind: "doc" | "table" | "code" =
    format === "csv" ? "table" : format === "json" || format === "html" ? "code" : "doc";
  const info = FILE_FORMATS[format];
  const baseName = kind === "table" ? "planilha" : kind === "code" ? "dados" : "documento";
  const [progress, setProgress] = useState(3);
  useEffect(() => {
    const t = window.setInterval(() => {
      setProgress((p) => Math.min(97, p + (97 - p) * 0.016 + Math.random() * 0.45));
    }, 130);
    return () => window.clearInterval(t);
  }, []);
  const phase =
    progress < 22 ? 0 : progress < 45 ? 1 : progress < 68 ? 2 : progress < 87 ? 3 : 4;
  const phases = FILE_PHASES[kind];
  const lines = kind === "code" ? CODE_LINES : DOC_LINES;
  const activeLine = lines.reduce(
    (acc, l, i) => (progress >= l.start ? i : acc),
    -1,
  );
  const cellStart = (idx: number) => 6 + (idx / (TABLE_COLS * TABLE_ROWS - 1)) * 84;

  return (
    <div className="min-w-0 flex-1" role="status" aria-label={`A Nova está criando o arquivo ${info.label}`}>
      <p
        key={phase}
        className="img-status-in mb-2.5 text-[15px] font-medium text-[var(--text)]"
        aria-live="polite"
      >
        {phases[phase]}
        <span aria-hidden>…</span>
      </p>
      <div className="relative w-full max-w-md pb-1 pl-1 pt-1">
        {/* folha de trás, levemente torta, como papel empilhado */}
        <div
          className="file-sheet-back absolute inset-0 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)]"
          aria-hidden
        />
        {/* a folha que está sendo escrita */}
        <div className="relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-sm">
          {/* ponta dobrada da folha */}
          <div
            className="absolute right-0 top-0 h-7 w-7"
            style={{
              background:
                "linear-gradient(225deg, var(--bg) 0 46%, var(--border) 46% 50%, var(--surface-2) 50% 100%)",
              borderTopRightRadius: 14,
            }}
            aria-hidden
          />
          {/* cabeçalho da folha: ícone, nome e formato */}
          <div className="flex items-center gap-2.5 border-b border-[var(--border)] px-4 py-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--teal-soft)] text-[var(--teal)]">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6M9 13h6M9 17h6" /></svg>
            </span>
            <span className="min-w-0 flex-1 truncate font-mono text-[13px] font-semibold text-[var(--text)]">
              {baseName}.{info.ext}
            </span>
            <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 font-mono text-[11px] font-bold uppercase tracking-wide text-[var(--accent-strong)]">
              .{info.ext}
            </span>
          </div>
          {/* corpo da folha */}
          <div className="px-5 py-4" aria-hidden>
            {kind === "table" ? (
              <div
                className="grid gap-1.5"
                style={{ gridTemplateColumns: `repeat(${TABLE_COLS}, minmax(0, 1fr))` }}
              >
                {Array.from({ length: TABLE_COLS * TABLE_ROWS }, (_, idx) => {
                  const filled = progress >= cellStart(idx);
                  const header = idx < TABLE_COLS;
                  return (
                    <div
                      key={idx}
                      className={`flex h-6 items-center rounded-md border px-1.5 transition-all duration-500 ${
                        filled
                          ? header
                            ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                            : "border-[var(--teal)] bg-[var(--teal-soft)]"
                          : "border-[var(--border)] bg-transparent"
                      }`}
                    >
                      <span
                        className={`h-1.5 rounded-full transition-all duration-500 ${
                          header ? "bg-[var(--accent)]" : "bg-[var(--teal)]"
                        }`}
                        style={{
                          width: filled ? `${55 + ((idx * 29) % 40)}%` : "0%",
                          opacity: filled ? 0.75 : 0,
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-2.5">
                {lines.map((l, i) => {
                  const on = progress >= l.start;
                  const isTitle = kind === "doc" && "tone" in l && l.tone === "title";
                  const isSub = kind === "doc" && "tone" in l && l.tone === "sub";
                  const indent = kind === "code" && "indent" in l ? l.indent : 0;
                  return (
                    <div
                      key={i}
                      className={`flex items-center gap-1.5 ${kind === "doc" && "gap" in l && l.gap ? "pt-2" : ""}`}
                      style={{ paddingLeft: indent * 18 }}
                    >
                      <span
                        className={`rounded-full transition-all duration-700 ease-out ${
                          isTitle
                            ? "h-3 bg-[var(--accent)]"
                            : isSub
                              ? "h-2.5 bg-[var(--teal)]"
                              : "h-2 bg-[var(--dim)]"
                        }`}
                        style={{
                          width: on ? l.w : "0%",
                          opacity: on ? (isTitle ? 0.85 : isSub ? 0.8 : 0.35) : 0,
                        }}
                      />
                      {i === activeLine && (
                        <span className="file-caret h-3.5 w-[2px] shrink-0 rounded bg-[var(--accent)]" />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          {/* selo de porcentagem, igual ao da imagem */}
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/65 px-3 py-1 text-[13px] font-semibold tabular-nums text-white">
            {Math.floor(progress)}%
          </div>
          {/* respiro para o selo não cobrir a última linha */}
          <div className="h-8" aria-hidden />
        </div>
      </div>
    </div>
  );
}

/* Cartão de "programando": uma janelinha de editor de código escura que
   vai se digitando sozinha enquanto a resposta é gerada — o texto de fase
   troca em cima ("Programando", "Escrevendo o código"…), as linhas nascem
   caractere a caractere com destaque de sintaxe nas cores da Nova
   (âmbar/teal), o número da linha atual acende, um cursor em bloco pisca
   no ponto da digitação, a barra de status mostra Ln/Col reais daquele
   ponto e as verificações "✓ sintaxe" e "✓ lógica" acendem conforme
   avança. Como na imagem e no arquivo, a porcentagem é uma estimativa
   visual — a geração real não informa progresso — e para antes dos 100%
   até a resposta chegar de verdade. */
const CODE_PHASES = [
  "Programando",
  "Planejando a estrutura",
  "Escrevendo o código",
  "Organizando as funções",
  "Testando e refinando",
];

type CodeToken = { t: string; c: string };
type CodeLineDef = { indent: number; tokens: CodeToken[] };

const KW = "font-semibold text-[#f5a623]";
const FN = "text-[#ffd479]";
const STR = "text-[#5ed3cf]";
const PLAIN = "text-[#f3e6cf]";
const PUNCT = "text-[#b3a28c]";
const COMMENT = "italic text-[#96836a]";

const CODE_LINES_DEF: CodeLineDef[] = [
  { indent: 0, tokens: [{ t: "// criando sua solução", c: COMMENT }] },
  {
    indent: 0,
    tokens: [
      { t: "function ", c: KW },
      { t: "criarApp", c: FN },
      { t: "() {", c: PUNCT },
    ],
  },
  {
    indent: 1,
    tokens: [
      { t: "const ", c: KW },
      { t: "tela ", c: PLAIN },
      { t: "= ", c: PUNCT },
      { t: "document", c: PLAIN },
      { t: ".", c: PUNCT },
      { t: "querySelector", c: FN },
      { t: "(", c: PUNCT },
      { t: '"#app"', c: STR },
      { t: ");", c: PUNCT },
    ],
  },
  {
    indent: 1,
    tokens: [
      { t: "const ", c: KW },
      { t: "itens ", c: PLAIN },
      { t: "= [];", c: PUNCT },
    ],
  },
  { indent: 0, tokens: [] },
  {
    indent: 1,
    tokens: [
      { t: "function ", c: KW },
      { t: "adicionar", c: FN },
      { t: "(texto) {", c: PUNCT },
    ],
  },
  {
    indent: 2,
    tokens: [
      { t: "itens", c: PLAIN },
      { t: ".", c: PUNCT },
      { t: "push", c: FN },
      { t: "(texto);", c: PUNCT },
    ],
  },
  {
    indent: 2,
    tokens: [
      { t: "tela", c: PLAIN },
      { t: ".", c: PUNCT },
      { t: "textContent ", c: PLAIN },
      { t: "= ", c: PUNCT },
      { t: "itens", c: PLAIN },
      { t: ".", c: PUNCT },
      { t: "join", c: FN },
      { t: "(", c: PUNCT },
      { t: '", "', c: STR },
      { t: ");", c: PUNCT },
    ],
  },
  { indent: 1, tokens: [{ t: "}", c: PUNCT }] },
  { indent: 0, tokens: [] },
  {
    indent: 1,
    tokens: [
      { t: "adicionar", c: FN },
      { t: "(", c: PUNCT },
      { t: '"Olá, mundo!"', c: STR },
      { t: ");", c: PUNCT },
    ],
  },
  {
    indent: 1,
    tokens: [
      { t: "return ", c: KW },
      { t: "{ itens, adicionar };", c: PUNCT },
    ],
  },
  { indent: 0, tokens: [{ t: "}", c: PUNCT }] },
];

function CodeGeneratingCard() {
  const [progress, setProgress] = useState(3);
  useEffect(() => {
    const t = window.setInterval(() => {
      setProgress((p) => Math.min(97, p + (97 - p) * 0.016 + Math.random() * 0.45));
    }, 130);
    return () => window.clearInterval(t);
  }, []);
  const phase =
    progress < 22 ? 0 : progress < 45 ? 1 : progress < 68 ? 2 : progress < 87 ? 3 : 4;

  const plainLines = useMemo(
    () => CODE_LINES_DEF.map((l) => l.tokens.map((tk) => tk.t).join("")),
    [],
  );
  const totalChars = useMemo(
    () => plainLines.reduce((acc, l) => acc + l.length + 1, 0),
    [plainLines],
  );
  const typed = Math.min(totalChars, Math.floor((progress / 97) * totalChars));

  /* Ponto atual da digitação: linha e coluna derivadas dos caracteres já
     "digitados", para a barra de status e para o cursor. */
  let remaining = typed;
  let cursorLine = 0;
  let cursorCol = 0;
  for (let i = 0; i < plainLines.length; i++) {
    const len = (plainLines[i] ?? "").length;
    if (remaining <= len) {
      cursorLine = i;
      cursorCol = remaining;
      break;
    }
    remaining -= len + 1;
    cursorLine = i;
    cursorCol = len;
  }

  /* Fatia os tokens de uma linha até o número de caracteres visíveis. */
  const visibleTokens = (lineIdx: number): CodeToken[] => {
    let before = 0;
    for (let i = 0; i < lineIdx; i++) before += (plainLines[i] ?? "").length + 1;
    const vis = Math.max(0, Math.min((plainLines[lineIdx] ?? "").length, typed - before));
    const out: CodeToken[] = [];
    let left = vis;
    for (const tk of CODE_LINES_DEF[lineIdx]?.tokens ?? []) {
      if (left <= 0) break;
      out.push({ t: tk.t.slice(0, left), c: tk.c });
      left -= tk.t.length;
    }
    return out;
  };

  return (
    <div className="min-w-0 flex-1" role="status" aria-label="A Nova está programando">
      <p
        key={phase}
        className="img-status-in mb-2.5 text-[15px] font-medium text-[var(--text)]"
        aria-live="polite"
      >
        {CODE_PHASES[phase]}
        <span aria-hidden>…</span>
      </p>
      <div className="relative w-full max-w-md overflow-hidden rounded-2xl border border-[#463829] bg-[#241a10] shadow-sm">
        {/* barra da janela do editor */}
        <div className="flex items-center gap-2 border-b border-white/10 px-3.5 py-2.5">
          <span className="flex gap-1.5" aria-hidden>
            <span className="h-2.5 w-2.5 rounded-full bg-[#e05d4d]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--accent)]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#4caf6d]" />
          </span>
          <span className="ml-1 flex items-center gap-1.5 rounded-md bg-white/10 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#f3e6cf]">
            <span className="rounded bg-[var(--accent)] px-1 font-sans text-[9px] font-bold text-[#241a10]">JS</span>
            app.js
          </span>
          <span className="ml-auto font-mono text-[11px] text-[#96836a]">JavaScript</span>
        </div>
        {/* corpo do código */}
        <div className="relative px-0 py-3" aria-hidden>
          <div className="code-scan" />
          {CODE_LINES_DEF.map((line, i) => {
            const isCurrent = i === cursorLine;
            const toks = visibleTokens(i);
            return (
              <div
                key={i}
                className={`flex items-baseline font-mono text-[12.5px] leading-[1.75] ${isCurrent ? "bg-white/[0.06]" : ""}`}
              >
                <span
                  className={`w-9 shrink-0 select-none pr-3 text-right text-[11px] ${isCurrent ? "font-bold text-[var(--accent)]" : "text-[#6f5f49]"}`}
                >
                  {i + 1}
                </span>
                <span
                  className="whitespace-pre"
                  style={{ paddingLeft: line.indent * 16 }}
                >
                  {toks.map((tk, j) => (
                    <span key={j} className={tk.c}>{tk.t}</span>
                  ))}
                  {isCurrent && (
                    <span className="code-caret ml-[1px] inline-block h-[13px] w-[7px] translate-y-[2px] rounded-[1px] bg-[var(--accent)]" />
                  )}
                </span>
              </div>
            );
          })}
        </div>
        {/* verificações que acendem conforme avança (espaço reservado) */}
        <div className="flex h-6 items-center gap-3 px-3.5 font-mono text-[11px]" aria-hidden>
          {progress >= 55 && (
            <span className="code-check-in text-[#7bc98f]">✓ sintaxe ok</span>
          )}
          {progress >= 78 && (
            <span className="code-check-in text-[#7bc98f]">✓ lógica ok</span>
          )}
        </div>
        {/* barra de status do editor */}
        <div className="flex items-center justify-between border-t border-white/10 bg-white/[0.04] px-3.5 py-2 font-mono text-[11px] text-[#b3a28c]">
          <span aria-hidden>
            Ln {cursorLine + 1}, Col {cursorCol + 1}
          </span>
          <span className="rounded-full bg-black/50 px-2.5 py-0.5 text-[12px] font-semibold tabular-nums text-white">
            {Math.floor(progress)}%
          </span>
        </div>
      </div>
    </div>
  );
}

function MessageBubble({
  message,
  notice,
  voiceRate,
  mascotAnimated,
  freshImage = false,
  freshFile = false,
  freshCode = false,
  conversationId = null,
  onRegenerateProject,
  onElementEdit,
  onPublished,
  onImageEdited,
  onViewImage,
}: {
  message: MessageRow;
  notice?: string;
  voiceRate: number;
  mascotAnimated: boolean;
  freshImage?: boolean;
  freshFile?: boolean;
  freshCode?: boolean;
  conversationId?: number | null;
  onRegenerateProject?: () => void;
  onElementEdit?: (req: {
    element: { tag: string; text: string; path: string };
    instruction: string;
  }) => void;
  onPublished?: (code: string) => void;
  onImageEdited?: (conversationId: number, messageId: number) => void;
  onViewImage?: (url: string, alt: string) => void;
}) {
  const [copyState, setCopyState] = useState<"idle" | "ok" | "error">("idle");
  const copyTimer = useRef<number | null>(null);
  const [imgEditOpen, setImgEditOpen] = useState(false);
  const [imgEditText, setImgEditText] = useState("");
  const bubbleQueryClient = useQueryClient();
  const imgEditMutation = useMutation({
    mutationFn: async (args: Parameters<typeof api.editImage>[0]) =>
      await api.editImage(args),
    onSuccess: (data) => {
      setImgEditOpen(false);
      setImgEditText("");
      void bubbleQueryClient.invalidateQueries({ queryKey: ["gallery"] });
      onImageEdited?.(data.conversationId, data.messageId);
    },
  });
  useEffect(
    () => () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    },
    [],
  );
  /* Projeto ao vivo: se a resposta traz um site em HTML, ele vira uma
     prévia rodando na conversa (aba Código editável, estilo Lovable) e o
     bloco de código sai do texto — o código vive dentro da prévia. */
  const project = useMemo(
    () => (message.role === "assistant" ? extractProject(message.content) : null),
    [message.content],
  );
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-3xl rounded-br-md bg-[var(--accent)] px-4 py-3 text-white">
          <p className="whitespace-pre-wrap text-[15px] leading-relaxed">{message.content}</p>
        </div>
      </div>
    );
  }
  return (
    <div>
      {notice && (
        <p className="mb-2 rounded-2xl border border-[var(--danger)] bg-[#fbeae7] px-3.5 py-2.5 text-[13px] leading-relaxed text-[var(--danger)] dark:bg-[#3d1f1a]">
          ⚠️ Não consegui usar a sua IA conectada agora: {notice} Respondi com o
          motor da Nova desta vez — a sua IA continua selecionada no topo do chat.
        </p>
      )}
      <div className="flex items-start gap-2.5">
        <MiniMascot size={30} animated={mascotAnimated} />
        <div className="min-w-0 flex-1">
          <div className={`rounded-3xl rounded-bl-md border border-[var(--border)] bg-[var(--surface)] px-4 py-3 ${freshCode ? "code-reveal" : ""}`}>
            {message.imageUrl && (
              <button
                type="button"
                onClick={() => {
                  const url = message.imageUrl;
                  if (url) onViewImage?.(url, message.content);
                }}
                aria-label="Ampliar imagem para ver melhor e dar zoom"
                className="group relative mb-3 block w-full max-w-md cursor-zoom-in overflow-hidden rounded-2xl p-0 text-left"
              >
                <img
                  src={message.imageUrl}
                  alt={message.content}
                  className={`block w-full object-cover ${freshImage ? "img-reveal" : ""}`}
                  loading="lazy"
                />
                <span className="pointer-events-none absolute right-2.5 bottom-2.5 flex items-center gap-1.5 rounded-full bg-black/55 px-2.5 py-1.5 text-[11.5px] font-bold text-white">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.8-3.8M11 8v6M8 11h6" /></svg>
                  Ampliar
                </span>
              </button>
            )}
            {message.imageUrl && imgEditOpen && (
              <div className="mb-3 rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-3">
                <p className="text-xs leading-relaxed text-[var(--dim)]">
                  A Nova cria uma <strong className="text-[var(--text)]">nova versão</strong>{" "}
                  desta imagem com o ajuste — a original fica salva na galeria.
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {["Mudar as cores para tons de azul", "Outro estilo: aquarela", "Mais detalhes e luz do pôr do sol"].map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => setImgEditText(chip)}
                      className="rounded-full bg-[var(--surface-2)] px-2.5 py-1 text-xs font-semibold text-[var(--dim)] hover:text-[var(--text)]"
                      style={{ minHeight: 26 }}
                    >
                      {chip}
                    </button>
                  ))}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <label className="sr-only" htmlFor={`img-edit-${message.id}`}>
                    O que mudar nesta imagem
                  </label>
                  <input
                    id={`img-edit-${message.id}`}
                    type="text"
                    value={imgEditText}
                    onChange={(e) => setImgEditText(e.target.value)}
                    {...FIELDS.editImage.instruction}
                    placeholder="Ex.: tirar o fundo e deixar branco, adicionar o texto “Nova”…"
                    className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[13px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
                    style={{ minHeight: 34 }}
                  />
                  <button
                    type="button"
                    disabled={!imgEditText.trim() || imgEditMutation.isPending}
                    onClick={() => {
                      const fromCaption = message.content.match(
                        /a partir do seu pedido: “([\s\S]+?)”/,
                      );
                      imgEditMutation.mutate({
                        conversationId,
                        originalPrompt: fromCaption?.[1] ?? message.content,
                        instruction: imgEditText.trim(),
                      });
                    }}
                    className="rounded-full bg-[var(--accent)] px-3.5 py-2 text-[12.5px] font-bold text-white hover:bg-[var(--accent-strong)] disabled:opacity-50"
                    style={{ minHeight: 34 }}
                  >
                    {imgEditMutation.isPending ? "Criando…" : "Criar nova versão"}
                  </button>
                </div>
                {imgEditMutation.isError && (
                  <p className="mt-2 text-xs font-medium text-[var(--danger)]">
                    Não consegui criar a nova versão agora. Tente de novo em alguns segundos.
                  </p>
                )}
              </div>
            )}
            {(!project || project.restContent) && (
              <Markdown text={project ? project.restContent : message.content} />
            )}
            {project && (
              <ProjectPreview
                messageId={message.id}
                project={project}
                onRegenerate={onRegenerateProject}
                onElementEdit={onElementEdit}
                onPublished={onPublished}
              />
            )}
            {message.fileUrl && (
              <div className={`mt-3 flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--teal)] bg-[var(--teal-soft)] px-4 py-3 ${freshFile ? "file-reveal" : ""}`}>
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--surface)] text-[var(--teal)]">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6M9 13h6M9 17h6" /></svg>
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-[var(--text)]" title={message.fileName ?? "Arquivo gerado"}>
                    {message.fileName ?? "Arquivo gerado"}
                  </p>
                  <p className="text-xs text-[var(--dim)]">
                    Arquivo pronto · {message.fileMimeType?.includes("pdf") ? "PDF" : message.fileMimeType?.includes("wordprocessingml") || message.fileName?.endsWith(".docx") ? "Word (.docx)" : message.fileMimeType?.includes("csv") ? "Planilha CSV" : message.fileMimeType?.includes("html") ? "Página HTML" : message.fileMimeType?.includes("json") ? "JSON" : message.fileMimeType?.includes("markdown") ? "Markdown" : "Texto"}
                  </p>
                </div>
                <a
                  href={message.fileUrl}
                  download={message.fileName ?? "nova-arquivo.txt"}
                  aria-label={`Baixar arquivo ${message.fileName ?? "gerado"}`}
                  className="shrink-0 rounded-full bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-white hover:bg-[var(--accent-strong)]"
                  style={{ minHeight: 40 }}
                >
                  Baixar arquivo
                </a>
              </div>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 px-1">
            <span className="text-xs font-medium text-[var(--teal)]">
              {message.engineLabel || "Nova"}
            </span>
            <span className="text-xs text-[var(--dim)]">
              {new Date(message.createdAt).toLocaleTimeString("pt-BR", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
            <button
              type="button"
              onClick={() => {
                void copyText(message.content).then((ok) => {
                  setCopyState(ok ? "ok" : "error");
                  if (copyTimer.current) window.clearTimeout(copyTimer.current);
                  copyTimer.current = window.setTimeout(
                    () => setCopyState("idle"),
                    ok ? 1600 : 3000,
                  );
                });
              }}
              aria-live="polite"
              className={`rounded-md px-2 py-1 text-xs font-medium hover:bg-[var(--surface-2)] ${
                copyState === "error"
                  ? "text-[var(--danger)]"
                  : copyState === "ok"
                    ? "text-[var(--ok)]"
                    : "text-[var(--dim)] hover:text-[var(--text)]"
              }`}
              style={{ minHeight: 28 }}
            >
              {copyState === "ok"
                ? "Copiado ✓"
                : copyState === "error"
                  ? "Não consegui copiar — tente de novo"
                  : "Copiar"}
            </button>
            <button
              type="button"
              onClick={() => speakText(message.content, voiceRate)}
              className="rounded-md px-2 py-1 text-xs font-medium text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
              style={{ minHeight: 28 }}
            >
              Ouvir
            </button>
            {message.imageUrl && (
              <button
                type="button"
                onClick={() => setImgEditOpen((v) => !v)}
                aria-expanded={imgEditOpen}
                className="rounded-md px-2 py-1 text-xs font-semibold text-[var(--teal)] hover:bg-[var(--surface-2)]"
                style={{ minHeight: 28 }}
              >
                Editar imagem
              </button>
            )}
            {message.imageUrl && (
              <a
                href={message.imageUrl}
                download="nova-imagem.png"
                className="rounded-md px-2 py-1 text-xs font-medium text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                style={{ minHeight: 28 }}
              >
                Baixar imagem
              </a>
            )}
            {message.fileUrl && (
              <a
                href={message.fileUrl}
                download={message.fileName ?? "nova-arquivo.txt"}
                className="rounded-md px-2 py-1 text-xs font-medium text-[var(--teal)] hover:bg-[var(--surface-2)]"
                style={{ minHeight: 28 }}
              >
                Baixar arquivo
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
