import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { setFailureNoticeText } from "@hatch/space-sdk/client";
import { api } from "./api";
import { Landing } from "./Landing";
import { ChatView, type EnterRequest } from "./ChatView";
import { SettingsModal, type SettingsTab } from "./SettingsModal";
import {
loadConnections,
loadSettings,
resolveTheme,
saveConnections,
saveSettings,
type Connection,
type ModeId,
type Settings,
} from "./lib";

try {
  setFailureNoticeText(() => "Algo deu errado. Tente de novo em alguns segundos.");
} catch {
  // SDK sem suporte nesta versão: o aviso padrão continua valendo.
}

interface Toast {
  id: number;
  msg: string;
  kind: "ok" | "warn" | "error";
}

export function App() {
  const [view, setView] = useState<"home" | "chat">("home");
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [connections, setConnections] = useState<Connection[]>(() => loadConnections());
  const [engineKey, setEngineKey] = useState<string>(
    () => loadSettings().defaultEngine,
  );
  const [settingsModal, setSettingsModal] = useState<{
    open: boolean;
    tab: SettingsTab;
  }>({ open: false, tab: "geral" });
  const [toast, setToast] = useState<Toast | null>(null);
  const [enterRequest, setEnterRequest] = useState<EnterRequest>({ nonce: 0 });
  const [newChatSignal, setNewChatSignal] = useState(0);
  const exportRef = useRef<(() => void) | null>(null);
  const toastTimer = useRef<number | null>(null);

  const conversationsQuery = useQuery({
    queryKey: ["conversations"],
    queryFn: () => api.listConversations({ limit: 50 }),
  });

  const notify = useCallback((msg: string, kind: "ok" | "warn" | "error" = "ok") => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), msg, kind });
    toastTimer.current = window.setTimeout(() => setToast(null), 5200);
  }, []);

  /* Persistência das preferências e das conexões (navegador). */
  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    saveConnections(connections);
  }, [connections]);

  /* Tema aplicado no documento inteiro. */
  useEffect(() => {
    const apply = () => {
      document.documentElement.dataset.theme = resolveTheme(settings.theme);
    };
    apply();
    if (settings.theme === "sistema") {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      mq.addEventListener("change", apply);
      return () => mq.removeEventListener("change", apply);
    }
    return undefined;
  }, [settings.theme]);

  /* Se a conexão selecionada sumiu ou foi desligada, volta para um modelo da Nova. */
  useEffect(() => {
    if (!engineKey.startsWith("conn:")) return;
    const conn = connections.find((c) => `conn:${c.id}` === engineKey);
    if (conn && conn.enabled) return;
    setEngineKey("builtin:flash");
    if (settings.defaultEngine === engineKey) {
      setSettings((s) => ({ ...s, defaultEngine: "builtin:flash" }));
    }
  }, [engineKey, connections, settings.defaultEngine]);

  const enterChat = useCallback((mode?: ModeId) => {
    setView("chat");
    setEnterRequest((prev) => ({ mode, nonce: prev.nonce + 1 }));
  }, []);

  const openSettings = useCallback((tab: SettingsTab) => {
    setSettingsModal({ open: true, tab });
  }, []);

  const registerExport = useCallback((fn: () => void) => {
    exportRef.current = fn;
  }, []);

  return (
    <>
      {view === "home" ? (
        <Landing mascotAnimated={settings.mascotAnim} onEnterChat={enterChat} />
      ) : (
        <ChatView
          settings={settings}
          connections={connections}
          engineKey={engineKey}
          onSelectEngine={setEngineKey}
          onOpenSettings={openSettings}
          onBackHome={() => setView("home")}
          notify={notify}
          enterRequest={enterRequest}
          newChatSignal={newChatSignal}
          onRegisterExport={registerExport}
        />
      )}

      <SettingsModal
        open={settingsModal.open}
        initialTab={settingsModal.tab}
        onClose={() => setSettingsModal((s) => ({ ...s, open: false }))}
        settings={settings}
        onSettings={setSettings}
        connections={connections}
        onConnections={setConnections}
        activeEngineKey={engineKey}
        onSelectEngine={setEngineKey}
        onNewConversation={() => setNewChatSignal((n) => n + 1)}
        onExportConversation={() => exportRef.current?.()}
        conversationCount={conversationsQuery.data?.conversations.length ?? 0}
        notify={notify}
      />

      {toast && (
        <div
          role="status"
          className={`fixed inset-x-0 bottom-6 z-[60] mx-auto w-fit max-w-[92vw] rounded-2xl px-4 py-3 text-sm font-medium shadow-xl ${
            toast.kind === "error"
              ? "bg-[var(--danger)] text-white"
              : toast.kind === "warn"
                ? "bg-[#8a5a00] text-white"
                : "bg-[var(--teal)] text-white"
          }`}
        >
          {toast.msg}
        </div>
      )}
    </>
  );
}
