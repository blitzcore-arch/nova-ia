import { useEffect, useRef, useState } from "react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import { api } from "./api";
import type { Actions } from "../../server/src/actions";
import { copyText } from "./lib";

const FIELDS = actionFields<typeof Actions>();

/* ------------------------------------------------------------------ *
 * Projeto ao vivo (estilo Lovable): quando a resposta da Nova traz um
 * site/página em HTML, o projeto aparece RODANDO numa prévia dentro da
 * própria conversa. A pessoa pode editar o código ali mesmo — a prévia
 * atualiza sozinha enquanto ela digita — e, quando pede uma mudança no
 * chat, a Nova devolve o arquivo completo atualizado e a prévia nova
 * aparece com ele. As edições feitas à mão ficam salvas neste navegador,
 * por mensagem, e dá para restaurar o original a qualquer momento.
 * ------------------------------------------------------------------ */

export interface ExtractedProject {
  html: string;
  /** A mensagem sem os blocos de código que viraram o projeto — eles
   *  continuam acessíveis (e editáveis) na aba Código da prévia. */
  restContent: string;
  /** A resposta foi cortada antes de fechar o bloco do projeto (o motor
   *  atingiu o limite de saída no meio do código): a prévia mostra o que
   *  chegou, mas o projeto pode estar incompleto. */
  truncated: boolean;
}

interface FenceBlock {
  lang: string;
  code: string;
  start: number;
  end: number;
  /** false quando a resposta acabou no meio do bloco, sem a cerca de
   *  fechamento — acontece quando o motor corta a saída no meio do código. */
  closed: boolean;
}

function parseFences(content: string): FenceBlock[] {
  const blocks: FenceBlock[] = [];
  const re = /```(\w*)\s*\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  let lastEnd = 0;
  while ((m = re.exec(content)) !== null) {
    blocks.push({
      lang: (m[1] ?? "").toLowerCase(),
      code: (m[2] ?? "").replace(/\s+$/, ""),
      start: m.index,
      end: m.index + m[0].length,
      closed: true,
    });
    lastEnd = m.index + m[0].length;
  }
  /* Cerca final sem fechamento: a resposta foi cortada no meio do bloco.
     O restante da mensagem É o código que chegou — sem isto, um projeto
     cortado pelo limite de saída do motor simplesmente não virava prévia
     nenhuma, e a pessoa ficava sem o botão de visualizar o projeto. */
  const tail = content.slice(lastEnd);
  const open = tail.match(/```(\w*)[ \t]*\n/);
  if (open && open.index !== undefined) {
    const code = tail
      .slice(open.index + open[0].length)
      .replace(/\s+$/, "");
    if (code.trim().length > 0) {
      blocks.push({
        lang: (open[1] ?? "").toLowerCase(),
        code,
        start: lastEnd + open.index,
        end: content.length,
        closed: false,
      });
    }
  }
  return blocks;
}

const FULL_DOC_RE = /<!doctype html|<html[\s>]/i;

function wrapFragment(body: string, css: string, js: string): string {
  const parts = [
    "<!DOCTYPE html>",
    '<html lang="pt-BR">',
    "<head>",
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
  ];
  if (css) parts.push(`<style>\n${css}\n</style>`);
  parts.push("</head>", "<body>", body);
  if (js) parts.push(`<script>\n${js}\n</script>`);
  parts.push("</body>", "</html>");
  return parts.join("\n");
}

/** Junta CSS/JS entregues em blocos separados dentro do documento HTML,
 *  só quando o documento ainda não tem os seus próprios. */
function injectAssets(doc: string, css: string, js: string): string {
  let out = doc;
  if (css && !/<style[\s>]/i.test(out)) {
    const style = `<style>\n${css}\n</style>`;
    out = /<\/head>/i.test(out)
      ? out.replace(/<\/head>/i, `${style}\n</head>`)
      : out.replace(/<body/i, `${style}\n<body`);
  }
  if (js && !/<script[\s>]/i.test(out)) {
    const script = `<script>\n${js}\n</script>`;
    out = /<\/body>/i.test(out)
      ? out.replace(/<\/body>/i, `${script}\n</body>`)
      : `${out}\n${script}`;
  }
  return out;
}

/** Procura um projeto web executável nos blocos de código da resposta:
 *  um bloco HTML completo (ou um fragmento HTML acompanhado de blocos
 *  CSS/JS). Devolve o HTML final montado e o restante da mensagem. */
export function extractProject(content: string): ExtractedProject | null {
  const blocks = parseFences(content);
  if (blocks.length === 0) return null;

  const htmlBlock =
    blocks.find(
      (b) => (b.lang === "html" || b.lang === "htm") && FULL_DOC_RE.test(b.code),
    ) ??
    blocks.find((b) => FULL_DOC_RE.test(b.code)) ??
    blocks.find((b) => b.lang === "html" || b.lang === "htm");
  if (!htmlBlock) return null;

  const cssBlock = blocks.find((b) => b !== htmlBlock && b.lang === "css");
  const jsBlock = blocks.find(
    (b) => b !== htmlBlock && (b.lang === "js" || b.lang === "javascript"),
  );
  const css = cssBlock?.code ?? "";
  const js = jsBlock?.code ?? "";

  const isFullDoc = FULL_DOC_RE.test(htmlBlock.code);
  // Fragmento HTML solto e curtinho costuma ser só um exemplo na
  // explicação — só vira projeto se vier acompanhado de CSS/JS ou for
  // substancial.
  if (!isFullDoc && !cssBlock && !jsBlock && htmlBlock.code.length < 400) {
    return null;
  }

  const consumed = new Set<FenceBlock>([htmlBlock]);
  let html: string;
  if (isFullDoc) {
    const hadStyle = /<style[\s>]/i.test(htmlBlock.code);
    const hadScript = /<script[\s>]/i.test(htmlBlock.code);
    html = injectAssets(htmlBlock.code, css, js);
    if (cssBlock && css && !hadStyle) consumed.add(cssBlock);
    if (jsBlock && js && !hadScript) consumed.add(jsBlock);
    if (!/^\s*<!doctype/i.test(html)) html = `<!DOCTYPE html>\n${html}`;
  } else {
    html = wrapFragment(htmlBlock.code, css, js);
    if (cssBlock) consumed.add(cssBlock);
    if (jsBlock) consumed.add(jsBlock);
  }

  let rest = "";
  let last = 0;
  for (const b of [...consumed].sort((a, b2) => a.start - b2.start)) {
    rest += content.slice(last, b.start);
    last = b.end;
  }
  rest += content.slice(last);
  rest = rest.replace(/\n{3,}/g, "\n\n").trim();

  return { html, restContent: rest, truncated: !htmlBlock.closed };
}

/* ------------------------------------------------------------------ *
 * Editar clicando: a prévia roda num iframe isolado (sem acesso ao DOM
 * daqui), então injetamos uma pontezinha no HTML do projeto: quando o
 * modo "Editar clicando" está ligado, ela marca o elemento sob o mouse
 * e, no clique, avisa a Nova (via postMessage, com uma chave combinada)
 * qual elemento foi tocado — tag, texto e caminho na página. A pessoa
 * então pede a mudança só naquele pedaço, no campo rápido do cartão.
 * ------------------------------------------------------------------ */

export interface SelectedElement {
  tag: string;
  text: string;
  path: string;
}

function withEditBridge(html: string, token: string): string {
  const script = [
    "<script>",
    "(function(){",
    "var TOKEN=" + JSON.stringify(token) + ";",
    "var enabled=false;var last=null;",
    "function outline(el,on){try{el.style.outline=on?'2px solid #e8930c':'';el.style.outlineOffset=on?'1px':'';el.style.cursor=on?'pointer':'';}catch(e){}}",
    "window.addEventListener('message',function(e){var d=e.data;if(!d||d.type!=='nova-edit-mode'||d.token!==TOKEN)return;enabled=!!d.enabled;if(!enabled&&last){outline(last,false);last=null;}});",
    "document.addEventListener('mouseover',function(e){if(!enabled)return;if(last&&last!==e.target)outline(last,false);last=e.target;if(last)outline(last,true);},true);",
    "document.addEventListener('click',function(e){if(!enabled)return;e.preventDefault();e.stopPropagation();var el=e.target;if(!el||!el.tagName)return;",
    "var parts=[];var n=el;while(n&&n.tagName&&parts.length<5){parts.unshift(n.tagName.toLowerCase());n=n.parentElement;}",
    "var text='';try{text=(el.innerText||el.textContent||'').replace(/\\s+/g,' ').trim().slice(0,180);}catch(err){}",
    "window.parent.postMessage({type:'nova-element-selected',token:TOKEN,tag:el.tagName.toLowerCase(),text:text,path:parts.join(' > ')},'*');",
    "},true);",
    "})();",
    "<\/script>",
  ].join("\n");
  if (/<\/body>/i.test(html)) return html.replace(/<\/body>/i, `${script}\n</body>`);
  return `${html}\n${script}`;
}

/* ------------------------------------------------------------- versões */

export interface ProjectVersion {
  id: string;
  label: string;
  at: number;
  html: string;
}

const VERSIONS_PREFIX = "nova-projeto-versoes-v2-";

function loadVersions(key: string, original: string): ProjectVersion[] {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as ProjectVersion[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // sem armazenamento: a história começa agora
  }
  return [{ id: "original", label: "Versão da Nova", at: Date.now(), html: original }];
}

/* ------------------------------------------------------------------ */

const STORAGE_PREFIX = "nova-projeto-v1-";

export function ProjectPreview({
  messageId,
  project,
  onRegenerate,
  onElementEdit,
  onPublished,
}: {
  messageId: number;
  project: ExtractedProject;
  /** Pede à Nova, nesta mesma conversa, o projeto de novo e completo —
   *  é a saída para uma resposta antiga que chegou cortada no meio do
   *  código (o jogo/site abre quebrado, sem funcionar). */
  onRegenerate?: () => void;
  /** Pedido de mudança em UM elemento clicado na prévia: a conversa pede
   *  à Nova o arquivo completo de novo, mudando só aquele pedaço. */
  onElementEdit?: (req: { element: SelectedElement; instruction: string }) => void;
  /** Avisa a conversa quando o projeto é publicado (mascote comemora). */
  onPublished?: (code: string) => void;
}) {
  const original = project.html;
  const storageKey = `${STORAGE_PREFIX}${messageId}`;
  const versionsKey = `${VERSIONS_PREFIX}${messageId}`;
  const bridgeToken = `nova-proj-${messageId}`;
  const [code, setCode] = useState<string>(() => {
    try {
      return localStorage.getItem(storageKey) ?? original;
    } catch {
      return original;
    }
  });
  const [live, setLive] = useState<string>(code);
  const [tab, setTab] = useState<"previa" | "codigo">("previa");
  const [expanded, setExpanded] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "ok" | "error">("idle");
  const copyTimer = useRef<number | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  /* Versões: a versão que a Nova gerou, cada edição salva e cada
     restauração viram uma entrada restaurável nesta lista. */
  const [versions, setVersions] = useState<ProjectVersion[]>(() =>
    loadVersions(versionsKey, original),
  );
  const [showVersions, setShowVersions] = useState(false);

  /* Publicar dentro da Nova (código curto, não é link público). */
  const [publishState, setPublishState] = useState<"idle" | "working" | "error">("idle");
  const [publishedCode, setPublishedCode] = useState<string | null>(null);
  const [publishCopy, setPublishCopy] = useState<"idle" | "ok" | "error">("idle");

  /* Editar clicando na prévia. */
  const [editMode, setEditMode] = useState(false);
  const [selected, setSelected] = useState<SelectedElement | null>(null);
  const [editText, setEditText] = useState("");

  /* A prévia acompanha a digitação (com um respiro de 350 ms) e a edição
     fica salva neste navegador, para não se perder ao recarregar. */
  useEffect(() => {
    const t = window.setTimeout(() => {
      setLive(code);
      try {
        if (code === original) localStorage.removeItem(storageKey);
        else localStorage.setItem(storageKey, code);
      } catch {
        // armazenamento indisponível: a edição vale só nesta sessão
      }
    }, 350);
    return () => window.clearTimeout(t);
  }, [code, original, storageKey]);

  /* Snapshot automático das edições: parou de digitar por uns segundos
     com um código diferente da última versão, vira versão restaurável. */
  useEffect(() => {
    const t = window.setTimeout(() => {
      setVersions((prev) => {
        const last = prev[prev.length - 1];
        if (!last || last.html === code) return prev;
        const next = [
          ...prev,
          {
            id: `v${Date.now().toString(36)}`,
            label: code === original ? "Restauração da versão da Nova" : "Edição sua",
            at: Date.now(),
            html: code,
          },
        ];
        return next.slice(-20);
      });
    }, 2500);
    return () => window.clearTimeout(t);
  }, [code, original]);

  useEffect(() => {
    try {
      localStorage.setItem(versionsKey, JSON.stringify(versions));
    } catch {
      // sem armazenamento: as versões valem só nesta sessão
    }
  }, [versions, versionsKey]);

  /* Ponte do "editar clicando": recebe o elemento tocado dentro da prévia. */
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const d = e.data as
        | { type?: string; token?: string; tag?: string; text?: string; path?: string }
        | null;
      if (!d || d.type !== "nova-element-selected" || d.token !== bridgeToken) return;
      setSelected({
        tag: d.tag ?? "elemento",
        text: d.text ?? "",
        path: d.path ?? "",
      });
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [bridgeToken]);

  /* Liga/desliga o modo de clique dentro da prévia. */
  useEffect(() => {
    iframeRef.current?.contentWindow?.postMessage(
      { type: "nova-edit-mode", token: bridgeToken, enabled: editMode },
      "*",
    );
    if (!editMode) setSelected(null);
  }, [editMode, bridgeToken, live]);

  useEffect(
    () => () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  const restoreVersion = (v: ProjectVersion) => {
    setCode(v.html);
    setTab("previa");
  };

  const publish = async () => {
    setPublishState("working");
    try {
      const titleMatch = code.match(/<title>([^<]{1,110})<\/title>/i);
      const title = titleMatch?.[1]?.trim() || "Site criado na Nova";
      const res = await api.publishProject({ title, html: code });
      setPublishedCode(res.code);
      setPublishState("idle");
      setVersions((prev) => [
        ...prev,
        {
          id: `pub${Date.now().toString(36)}`,
          label: `Publicada (código ${res.code})`,
          at: Date.now(),
          html: code,
        },
      ]);
      onPublished?.(res.code);
    } catch {
      setPublishState("error");
    }
  };

  useEffect(() => {
    if (!expanded) return undefined;
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = prev;
    };
  }, [expanded]);

  const edited = code !== original;

  const download = () => {
    const blob = new Blob([code], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "index.html";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const onCopy = () => {
    void copyText(code).then((ok) => {
      setCopyState(ok ? "ok" : "error");
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(
        () => setCopyState("idle"),
        ok ? 1600 : 3000,
      );
    });
  };

  const tabBtn = (id: "previa" | "codigo", label: string) => (
    <button
      key={id}
      type="button"
      onClick={() => setTab(id)}
      aria-pressed={tab === id}
      className={`rounded-full px-3 py-1.5 text-[12.5px] font-bold ${
        tab === id
          ? "bg-[var(--accent)] text-white"
          : "bg-[var(--surface-2)] text-[var(--dim)] hover:text-[var(--text)]"
      }`}
      style={{ minHeight: 30 }}
    >
      {label}
    </button>
  );

  const paneHeight = expanded ? "flex-1 min-h-0" : "h-[380px] sm:h-[460px]";

  return (
    <div
      className={
        expanded
          ? "fixed inset-0 z-50 flex flex-col bg-[var(--surface)] p-3 sm:p-5"
          : "mt-3 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]"
      }
      role={expanded ? "dialog" : undefined}
      aria-modal={expanded || undefined}
      aria-label="Projeto ao vivo gerado pela Nova"
    >
      {/* barra do projeto */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] px-3 py-2.5">
        <span className="flex items-center gap-2 text-[13px] font-bold text-[var(--text)]">
          <span className="relative flex h-2.5 w-2.5" aria-hidden>
            <span className="absolute h-full w-full animate-ping rounded-full bg-[var(--ok)] opacity-60" />
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--ok)]" />
          </span>
          Projeto ao vivo
        </span>
        <span className="rounded-md bg-[var(--surface-2)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--dim)]">
          index.html
        </span>
        {edited && (
          <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent-strong)]">
            editado por você
          </span>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {tabBtn("previa", "Prévia")}
          {tabBtn("codigo", "Código")}
          <button
            type="button"
            onClick={onCopy}
            aria-live="polite"
            className={`rounded-full px-3 py-1.5 text-[12.5px] font-semibold hover:bg-[var(--surface-2)] ${
              copyState === "error"
                ? "text-[var(--danger)]"
                : copyState === "ok"
                  ? "text-[var(--ok)]"
                  : "text-[var(--dim)] hover:text-[var(--text)]"
            }`}
            style={{ minHeight: 30 }}
          >
            {copyState === "ok"
              ? "Copiado ✓"
              : copyState === "error"
                ? "Não copiou"
                : "Copiar código"}
          </button>
          <button
            type="button"
            onClick={download}
            className="rounded-full px-3 py-1.5 text-[12.5px] font-semibold text-[var(--teal)] hover:bg-[var(--teal-soft)]"
            style={{ minHeight: 30 }}
          >
            Baixar .html
          </button>
          <button
            type="button"
            onClick={() => setShowVersions((v) => !v)}
            aria-expanded={showVersions}
            className="rounded-full px-3 py-1.5 text-[12.5px] font-semibold text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
            style={{ minHeight: 30 }}
          >
            Versões ({versions.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setEditMode((v) => !v);
              setTab("previa");
            }}
            aria-pressed={editMode}
            className={`rounded-full px-3 py-1.5 text-[12.5px] font-bold ${
              editMode
                ? "bg-[var(--accent)] text-white"
                : "text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
            }`}
            style={{ minHeight: 30 }}
          >
            {editMode ? "Editando: toque num elemento" : "Editar clicando"}
          </button>
          <button
            type="button"
            onClick={() => void publish()}
            disabled={publishState === "working"}
            className="rounded-full bg-[var(--teal)] px-3 py-1.5 text-[12.5px] font-bold text-white hover:opacity-90 disabled:opacity-50"
            style={{ minHeight: 30 }}
          >
            {publishState === "working" ? "Publicando…" : "Publicar"}
          </button>
          {edited && (
            <button
              type="button"
              onClick={() => setCode(original)}
              className="rounded-full px-3 py-1.5 text-[12.5px] font-semibold text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
              style={{ minHeight: 30 }}
            >
              Restaurar original
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-label={expanded ? "Fechar projeto em tela cheia" : "Abrir projeto em tela cheia"}
            className="rounded-full px-3 py-1.5 text-[12.5px] font-semibold text-[var(--dim)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
            style={{ minHeight: 30 }}
          >
            {expanded ? "Fechar ✕" : "Tela cheia"}
          </button>
        </div>
      </div>

      {/* painel de versões: cada geração/edição vira uma versão
          restaurável com um toque */}
      {showVersions && (
        <div className="border-b border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
          <p className="text-xs font-bold uppercase tracking-wide text-[var(--dim)]">
            Versões deste projeto
          </p>
          <ul className="mt-1.5 space-y-1">
            {[...versions].reverse().map((v) => {
              const current = v.html === code;
              return (
                <li
                  key={v.id}
                  className="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                >
                  <span className="min-w-0 flex-1 truncate font-medium text-[var(--text)]">
                    {v.label}
                    <span className="text-[var(--dim)]">
                      {" · "}
                      {new Date(v.at).toLocaleString("pt-BR", {
                        day: "2-digit",
                        month: "2-digit",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </span>
                  {current ? (
                    <span className="rounded-full bg-[var(--teal-soft)] px-2 py-0.5 font-bold text-[var(--teal)]">
                      atual
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => restoreVersion(v)}
                      className="rounded-full bg-[var(--accent-soft)] px-2.5 py-1 font-bold text-[var(--accent-strong)] hover:bg-[var(--accent)] hover:text-white"
                      style={{ minHeight: 26 }}
                    >
                      Restaurar esta
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">
            Cada edição salva e cada nova resposta da Nova com o projeto
            atualizado entram aqui. Restaurar troca a prévia na hora — e a
            versão restaurada também entra na lista, então nada se perde.
          </p>
        </div>
      )}

      {/* resultado da publicação: código interno da Nova, com o aviso
          honesto de que não é um link público da internet */}
      {(publishedCode || publishState === "error") && (
        <div
          className={`border-b border-[var(--border)] px-3 py-2.5 ${
            publishState === "error" ? "bg-[#fbeae7] dark:bg-[#3d1f1a]" : "bg-[var(--teal-soft)]"
          }`}
          role="status"
        >
          {publishState === "error" ? (
            <p className="text-xs leading-relaxed font-medium text-[var(--danger)]">
              Não consegui publicar agora. Tente de novo em alguns segundos —
              o projeto continua aqui, nada foi perdido.
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 text-xs leading-relaxed text-[var(--text)]">
                <strong>Publicado na Nova ✓</strong> Código do projeto:{" "}
                <strong className="font-mono text-sm tracking-widest">{publishedCode}</strong>
                <br />
                Quem usa a Nova abre este site em <strong>Projetos publicados</strong>{" "}
                com esse código. Não é um link público da internet — para
                compartilhar fora da Nova, use <strong>Baixar .html</strong>.
              </p>
              <button
                type="button"
                onClick={() => {
                  if (publishedCode) {
                    void copyText(publishedCode).then((ok) =>
                      setPublishCopy(ok ? "ok" : "error"),
                    );
                  }
                }}
                className="rounded-full bg-[var(--surface)] px-3 py-1.5 text-[12.5px] font-bold text-[var(--teal)] hover:opacity-90"
                style={{ minHeight: 30 }}
              >
                {publishCopy === "ok"
                  ? "Código copiado ✓"
                  : publishCopy === "error"
                    ? "Não copiou"
                    : "Copiar código"}
              </button>
            </div>
          )}
        </div>
      )}

      {/* elemento clicado na prévia: pedir a mudança só naquele pedaço */}
      {editMode && (
        <div className="border-b border-[var(--border)] bg-[var(--accent-soft)] px-3 py-2.5">
          {selected ? (
            <div>
              <p className="text-xs leading-relaxed text-[var(--text)]">
                Elemento selecionado: <strong>&lt;{selected.tag}&gt;</strong>
                {selected.text && (
                  <>
                    {" "}— “<span className="font-medium">{selected.text}</span>”
                  </>
                )}
                <span className="block truncate text-[var(--dim)]">{selected.path}</span>
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <label className="sr-only" htmlFor={`edit-text-${messageId}`}>
                  O que mudar neste elemento
                </label>
                <input
                  id={`edit-text-${messageId}`}
                  type="text"
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  {...FIELDS.editImage.instruction}
                  placeholder="Ex.: muda a cor para azul, ou o novo texto…"
                  className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[13px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  style={{ minHeight: 34 }}
                />
                {selected.text && code.includes(selected.text) && (
                  <button
                    type="button"
                    disabled={!editText.trim()}
                    onClick={() => {
                      setCode(code.replace(selected.text, editText.trim()));
                      setEditText("");
                    }}
                    className="rounded-full bg-[var(--surface)] px-3 py-2 text-[12.5px] font-bold text-[var(--accent-strong)] disabled:opacity-50"
                    style={{ minHeight: 34 }}
                  >
                    Trocar o texto aqui
                  </button>
                )}
                <button
                  type="button"
                  disabled={!editText.trim() || !onElementEdit}
                  onClick={() => {
                    onElementEdit?.({ element: selected, instruction: editText.trim() });
                    setEditText("");
                    setEditMode(false);
                  }}
                  className="rounded-full bg-[var(--accent)] px-3 py-2 text-[12.5px] font-bold text-white hover:bg-[var(--accent-strong)] disabled:opacity-50"
                  style={{ minHeight: 34 }}
                >
                  Pedir à Nova
                </button>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">
                “Trocar o texto aqui” muda o texto na hora, neste aparelho.
                “Pedir à Nova” manda a mudança no chat e ela devolve o projeto
                inteiro atualizado, mudando só este pedaço.
              </p>
            </div>
          ) : (
            <p className="text-xs leading-relaxed font-medium text-[var(--accent-strong)]">
              Modo de edição ligado: toque em qualquer texto ou elemento do
              site aqui embaixo para selecionar — depois é só dizer o que
              mudar naquele pedaço.
            </p>
          )}
        </div>
      )}

      {/* botão grande de visualizar: é ELE que a pessoa procura quando
          quer ver o projeto rodando — abre a prévia em tela cheia */}
      {!expanded && (
        <div className="border-b border-[var(--border)] px-3 py-2.5">
          <button
            type="button"
            onClick={() => {
              setTab("previa");
              setExpanded(true);
            }}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-3 text-[15px] font-bold text-white shadow-sm transition hover:bg-[var(--accent-strong)]"
            style={{ minHeight: 48 }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
              <path d="M8 5.5v13l11-6.5z" />
            </svg>
            Visualizar projeto
          </button>
          {project.truncated && (
            <div className="mt-2 rounded-xl bg-[var(--accent-soft)] px-3 py-2.5">
              <p className="text-xs leading-relaxed font-medium text-[var(--accent-strong)]">
                ⚠️ Esta resposta foi cortada antes do fim do arquivo — o
                projeto está incompleto e pode não funcionar (foi o que
                aconteceu com respostas geradas com o limite antigo).
              </p>
              {onRegenerate && (
                <button
                  type="button"
                  onClick={onRegenerate}
                  className="mt-2 rounded-full bg-[var(--accent)] px-3.5 py-2 text-[12.5px] font-bold text-white hover:bg-[var(--accent-strong)]"
                  style={{ minHeight: 34 }}
                >
                  Gerar a versão completa
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* na tela cheia o aviso de corte também aparece — sem ele, a pessoa
          abre o projeto, ele não funciona e parece um erro sem explicação */}
      {expanded && project.truncated && (
        <div className="flex flex-wrap items-center gap-2.5 border-b border-[var(--border)] bg-[var(--accent-soft)] px-3 py-2.5">
          <p className="min-w-0 flex-1 text-xs leading-relaxed font-medium text-[var(--accent-strong)]">
            ⚠️ Este projeto chegou cortado no meio do código, então ele pode
            não funcionar. Gere a versão completa para jogar/usar de verdade.
          </p>
          {onRegenerate && (
            <button
              type="button"
              onClick={() => {
                setExpanded(false);
                onRegenerate();
              }}
              className="rounded-full bg-[var(--accent)] px-3.5 py-2 text-[12.5px] font-bold text-white hover:bg-[var(--accent-strong)]"
              style={{ minHeight: 34 }}
            >
              Gerar a versão completa
            </button>
          )}
        </div>
      )}

      {/* corpo: prévia e/ou código (lado a lado na tela cheia em telas grandes) */}
      <div
        className={`grid min-h-0 ${expanded ? "flex-1 lg:grid-cols-2" : ""}`}
      >
        <div
          className={`${paneHeight} flex-col bg-white ${
            tab === "previa" ? "flex" : "hidden"
          } ${expanded ? "lg:flex" : ""}`}
        >
          <iframe
            ref={iframeRef}
            title="Prévia ao vivo do projeto — o site rodando"
            sandbox="allow-scripts allow-forms allow-popups allow-modals"
            srcDoc={withEditBridge(live, bridgeToken)}
            onLoad={() => {
              iframeRef.current?.contentWindow?.postMessage(
                { type: "nova-edit-mode", token: bridgeToken, enabled: editMode },
                "*",
              );
            }}
            className="h-full w-full flex-1 border-0 bg-white"
          />
        </div>
        <div
          className={`${paneHeight} flex-col bg-[#241a10] ${
            tab === "codigo" ? "flex" : "hidden"
          } ${expanded ? "lg:flex lg:border-l lg:border-white/10" : ""}`}
        >
          <label className="sr-only" htmlFor={`proj-code-${messageId}`}>
            Código do projeto — edite e a prévia atualiza sozinha
          </label>
          <textarea
            id={`proj-code-${messageId}`}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            {...FIELDS.publishProject.html}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="h-full w-full flex-1 resize-none bg-transparent p-3.5 font-mono text-[12.5px] leading-relaxed text-[#f3e6cf] outline-none"
          />
        </div>
      </div>

      <p className="border-t border-[var(--border)] px-3 py-2 text-xs leading-relaxed text-[var(--dim)]">
        {tab === "codigo"
          ? "A prévia atualiza sozinha enquanto você digita. Para uma mudança maior, peça no chat (ex.: “muda o fundo para azul”) — a Nova devolve o projeto atualizado e a prévia troca na hora."
          : "O site está rodando aqui mesmo. Quer mudar algo? Edite na aba Código e veja na hora, ou peça a mudança no chat."}
      </p>
    </div>
  );
}
