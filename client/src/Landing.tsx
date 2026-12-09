import type { ReactNode } from "react";
import { Mascot } from "./Mascot";
import type { ModeId } from "./lib";

const FEATURES: Array<{
  mode: ModeId;
  title: string;
  desc: string;
  icon: ReactNode;
}> = [
  {
    mode: "chat",
    title: "Conversar",
    desc: "Perguntas, explicações, textos, contas e ideias — respostas claras em português, na hora.",
    icon: (
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
    ),
  },
  {
    mode: "codigo",
    title: "Programar",
    desc: "Sites, apps, scripts e correções de bugs com código completo, pronto para copiar e rodar.",
    icon: <path d="m16 18 6-6-6-6M8 6l-6 6 6 6" />,
  },
  {
    mode: "imagem",
    title: "Criar imagem",
    desc: "Descreva a cena e a Nova gera a imagem de verdade, salva na sua galeria para baixar quando quiser.",
    icon: (
      <>
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <circle cx="9" cy="9" r="2" />
        <path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21" />
      </>
    ),
  },
  {
    mode: "video",
    title: "Criar vídeo",
    desc: "Roteiros, storyboards cena a cena e prompts prontos para geradores de vídeo.",
    icon: (
      <>
        <path d="m22 8-6 4 6 4V8Z" />
        <rect x="2" y="6" width="14" height="12" rx="2" />
      </>
    ),
  },
  {
    mode: "automacao",
    title: "Automatizar",
    desc: "Rotinas, checklists e fluxos passo a passo para tirar tarefas repetitivas do seu caminho.",
    icon: (
      <>
        <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
        <circle cx="12" cy="12" r="4" />
      </>
    ),
  },
  {
    mode: "arquivo",
    title: "Gerar arquivo",
    desc: "Peça um currículo em PDF, uma carta em Word, uma planilha ou um texto e baixe o arquivo pronto — escolha o formato na barra de escrever ou peça no próprio texto.",
    icon: (
      <>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6M9 13h6M9 17h6" />
      </>
    ),
  },
  {
    mode: "chat",
    title: "Sua própria IA",
    desc: "Conecte GPT, Claude, Gemini, Grok ou qualquer API compatível com a sua chave — e troque no topo do chat.",
    icon: (
      <path d="M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L19 3.5m-3.5 3.5L18 9.5" />
    ),
  },
];

const FAQS: Array<{ q: string; a: string }> = [
  {
    q: "A Nova responde de verdade ou é só visual?",
    a: "Ela responde de verdade. A Nova tem modelos próprios rodando no servidor e, se você conectar a sua chave de API, quem responde é a sua IA — GPT, Claude, Gemini, Grok ou outra — com o nome dela marcado em cada resposta. As imagens do modo imagem são geradas de verdade e ficam na sua galeria.",
  },
  {
    q: "Posso usar minha própria chave de API?",
    a: "Sim. No chat, abra Configurações → Chave de API, escolha o provedor (OpenAI, Anthropic/Claude, Google/Gemini, xAI/Grok, OpenRouter ou qualquer serviço compatível com a API da OpenAI), cole a chave e toque em “Testar conexão” — o teste é uma conversa real feita pelo servidor da Nova. Você pode salvar várias IAs, editar ou apagar cada uma, desligar as que não estiver usando e escolher no seletor no topo do chat quem responde a cada momento. As chaves ficam salvas neste navegador, neste aparelho, e são usadas na hora da chamada: nada é salvo no servidor da Nova. Se uma chamada falhar, a Nova avisa o motivo e responde com o motor dela, para você nunca ficar sem resposta.",
  },
  {
    q: "Por que agora funciona se antes dava “Failed to fetch”?",
    a: "Na versão antiga, o navegador tentava chamar o provedor direto e era bloqueado pelas regras de segurança dos provedores (CORS). Nesta versão com servidor, quem chama o provedor é o servidor da Nova — o navegador só conversa com a Nova. Sem bloqueio, sem erro de rede misterioso.",
  },
  {
    q: "Como a mascote interage?",
    a: "A Nova é uma estrelinha dourada de cachecol teal que respira, flutua, pisca e se mexe sozinha de tempos em tempos — ela tem vida própria. Toque nela para ver ela se espremer de alegria e falar em um balãozinho. No chat, ela acompanha o que está acontecendo: pensa junto enquanto a resposta é gerada e comemora quando a imagem fica pronta.",
  },
  {
    q: "Posso gerar arquivos para baixar?",
    a: "Sim. No chat, toque em “Gerar arquivo” na barra de escrever, escolha o formato — PDF (.pdf), Word (.docx), Texto (.txt), Markdown (.md), Página HTML (.html), Planilha CSV (.csv) ou JSON (.json) — ou peça o formato no próprio pedido, como “um currículo em PDF” ou “uma carta em Word”. PDF e Word são arquivos de verdade, montados no servidor: o PDF abre e imprime em qualquer aparelho, e o .docx abre editável no Word e no Google Docs. A Nova mostra o botão “Baixar arquivo” na resposta, e tudo fica em “Meus arquivos”, na lateral do chat, para baixar de novo quando quiser.",
  },
  {
    q: "Posso falar em vez de digitar?",
    a: "Sim. Toque no microfone ao lado da caixa de texto e fale em português — a Nova transcreve e envia (quando o navegador oferece ditado por voz). E nas Configurações → Voz e áudio você liga a leitura automática para ouvir as respostas, com a velocidade que preferir.",
  },
  {
    q: "Qual modelo devo usar?",
    a: "Flash para perguntas rápidas do dia a dia; Pro para planos, análises e explicações longas; Criativa para histórias, ideias e roteiros. E se você tiver uma chave de API, conecte a sua IA favorita e use ela como modelo principal — dá para trocar a qualquer momento no topo do chat.",
  },
];

export function Landing({
  mascotAnimated,
  onEnterChat,
}: {
  mascotAnimated: boolean;
  onEnterChat: (mode?: ModeId) => void;
}) {
  return (
    <div className="min-h-dvh bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)]/90 pt-safe backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <nav aria-label="Seções da página" className="hidden items-center gap-5 text-sm font-medium text-[var(--dim)] md:flex">
            <a className="hover:text-[var(--text)]" href="#recursos">Recursos</a>
            <a className="hover:text-[var(--text)]" href="#como-funciona">Como funciona</a>
            <a className="hover:text-[var(--text)]" href="#modelos">Modelos</a>
            <a className="hover:text-[var(--text)]" href="#precos">Planos</a>
            <a className="hover:text-[var(--text)]" href="#faq">FAQ</a>
          </nav>
          <span className="text-sm font-medium text-[var(--dim)] md:hidden">
            Programação · Imagem · Arquivos
          </span>
          <button
            type="button"
            onClick={() => onEnterChat()}
            className="rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[var(--accent-strong)]"
          >
            Ir para IA
          </button>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="mx-auto grid max-w-6xl items-center gap-10 px-4 pb-16 pt-10 md:grid-cols-[1.05fr_0.95fr] md:pt-16">
          <div>
            <p className="text-sm font-bold uppercase tracking-[0.14em] text-[var(--teal)]">
              Nova IA · agora com servidor
            </p>
            <h1 className="font-display mt-3 text-4xl font-extrabold leading-[1.05] sm:text-5xl">
              Uma IA com mascote, do seu jeito —{" "}
              <span className="text-[var(--accent-strong)]">com a sua própria chave de API.</span>
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-[var(--dim)]">
              A Nova conversa, programa, cria imagens, monta roteiros de vídeo e
              gera arquivos prontos para baixar — texto, planilha, HTML e mais.
              E se você tiver uma chave de API — GPT, Claude, Gemini, Grok ou
              qualquer provedor compatível — ela passa a responder com a sua IA,
              chamada pelo servidor, sem os bloqueios do navegador.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => onEnterChat()}
                className="rounded-full bg-[var(--accent)] px-7 py-3.5 text-base font-bold text-white shadow-md hover:bg-[var(--accent-strong)]"
              >
                Ir para IA
              </button>
              <a
                href="#como-funciona"
                className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-7 py-3.5 text-base font-semibold text-[var(--text)] hover:bg-[var(--surface-2)]"
              >
                Como funciona
              </a>
            </div>
            <dl className="mt-9 grid max-w-md grid-cols-3 gap-4 text-left">
              <div>
                <dt className="sr-only">Modos</dt>
                <dd className="font-display text-2xl font-bold">6</dd>
                <dd className="text-[13px] text-[var(--dim)]">modos de uso</dd>
              </div>
              <div>
                <dd className="font-display text-2xl font-bold">6+</dd>
                <dd className="text-[13px] text-[var(--dim)]">provedores de API</dd>
              </div>
              <div>
                <dd className="font-display text-2xl font-bold">0</dd>
                <dd className="text-[13px] text-[var(--dim)]">chaves salvas no servidor</dd>
              </div>
            </dl>
          </div>
          <div className="flex flex-col items-center justify-center rounded-[2rem] border border-[var(--border)] bg-[var(--surface)] px-6 py-10 shadow-sm">
            <Mascot size={240} animated={mascotAnimated} withBubble />
            <p className="mt-4 text-center text-sm text-[var(--dim)]">
              Toque na Nova — ela reage. No chat, ela pensa junto com você.
            </p>
          </div>
        </section>

        {/* Recursos */}
        <section id="recursos" className="border-t border-[var(--border)] bg-[var(--bg-soft)]">
          <div className="mx-auto max-w-6xl px-4 py-16">
            <h2 className="font-display text-3xl font-bold">Tudo que a Nova faz</h2>
            <p className="mt-2 max-w-2xl text-[var(--dim)]">
              Seis modos e um lugar para plugar a sua própria IA. Toque em um
              cartão para já abrir o chat naquele modo.
            </p>
            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((f) => (
                <button
                  key={f.title}
                  type="button"
                  onClick={() => onEnterChat(f.mode)}
                  className="group rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 text-left shadow-sm transition hover:border-[var(--accent)]"
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent-strong)]">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      {f.icon}
                    </svg>
                  </span>
                  <span className="font-display mt-3 block text-lg font-bold">{f.title}</span>
                  <span className="mt-1 block text-sm leading-relaxed text-[var(--dim)]">{f.desc}</span>
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Como funciona */}
        <section id="como-funciona" className="mx-auto max-w-6xl px-4 py-16">
          <h2 className="font-display text-3xl font-bold">Como funciona</h2>
          <div className="mt-8 grid gap-6 md:grid-cols-3">
            {[
              {
                n: "1",
                t: "Escolha o modo e o modelo",
                d: "Conversar, Programar, Imagem, Vídeo, Automatizar ou Gerar arquivo — e o modelo ideal: Flash para velocidade, Pro para profundidade, Criativa para ideias, ou a sua IA conectada.",
              },
              {
                n: "2",
                t: "Peça o que você precisa",
                d: "Digite ou fale. A Nova entende o contexto da conversa, lembra do que já foi dito e entrega texto, código, imagem ou um arquivo pronto para baixar.",
              },
              {
                n: "3",
                t: "(Opcional) Conecte a sua IA",
                d: "Em Configurações → Chave de API, cole a chave do seu provedor e teste. A chamada sai pelo servidor da Nova — sem CORS, sem “Failed to fetch”.",
              },
            ].map((s) => (
              <div key={s.n} className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <span className="font-display flex h-10 w-10 items-center justify-center rounded-full bg-[var(--teal)] text-lg font-bold text-white">
                  {s.n}
                </span>
                <h3 className="font-display mt-4 text-xl font-bold">{s.t}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{s.d}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Modelos */}
        <section id="modelos" className="border-t border-[var(--border)] bg-[var(--bg-soft)]">
          <div className="mx-auto max-w-6xl px-4 py-16">
            <h2 className="font-display text-3xl font-bold">Modelos da Nova — e os seus</h2>
            <p className="mt-2 max-w-2xl text-[var(--dim)]">
              Os modelos da casa rodam no servidor da Nova. Com a sua chave, o
              seletor do chat ganha as suas IAs também.
            </p>
            <div className="mt-8 grid gap-4 md:grid-cols-3">
              {[
                { t: "Nova Flash", d: "A rápida. Perguntas do dia a dia, contas, resumos e respostas diretas, sem esperar.", tag: "Velocidade" },
                { t: "Nova Pro", d: "A profunda. Planos, análises, explicações longas e código mais elaborado.", tag: "Profundidade" },
                { t: "Nova Criativa", d: "A das ideias. Histórias, nomes, roteiros, conceitos de imagem e vídeo.", tag: "Criatividade" },
              ].map((m) => (
                <div key={m.t} className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6">
                  <span className="rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-bold uppercase tracking-wide text-[var(--accent-strong)]">
                    {m.tag}
                  </span>
                  <h3 className="font-display mt-3 text-xl font-bold">{m.t}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{m.d}</p>
                </div>
              ))}
            </div>
            <div className="mt-4 rounded-3xl border border-[var(--teal)] bg-[var(--teal-soft)] p-6">
              <h3 className="font-display text-xl font-bold">+ As suas IAs conectadas</h3>
              <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[var(--text)]">
                OpenAI (GPT), Anthropic (Claude), Google (Gemini), xAI (Grok),
                OpenRouter ou qualquer endpoint compatível com a API da OpenAI.
                Conecte quantas quiser em Configurações → Chave de API e troque
                no seletor no topo do chat — cada resposta mostra quem respondeu.
              </p>
              <button
                type="button"
                onClick={() => onEnterChat()}
                className="mt-4 rounded-full bg-[var(--teal)] px-6 py-3 text-sm font-bold text-white hover:opacity-90"
              >
                Conectar minha IA
              </button>
            </div>
          </div>
        </section>

        {/* Preços */}
        <section id="precos" className="mx-auto max-w-6xl px-4 py-16">
          <h2 className="font-display text-3xl font-bold">Planos</h2>
          <p className="mt-2 text-[var(--dim)]">
            Nesta versão de teste, tudo está liberado e gratuito para você
            experimentar sem limites.
          </p>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {[
              {
                t: "Grátis",
                price: "R$ 0",
                per: "para sempre",
                d: "Para conhecer e usar todos os dias.",
                items: ["Conversa ilimitada", "Imagens geradas de verdade", "Código pronto para copiar", "Modelos da Nova", "Conectar a sua API"],
                cta: "Começar grátis",
                hot: false,
              },
              {
                t: "Pro",
                price: "R$ 24,90",
                per: "/mês",
                d: "Para quem cria e programa toda semana.",
                items: ["Tudo do Grátis", "Modelos Pro e Criativa", "Prioridade nas respostas", "Exportação de conversas"],
                cta: "Testar o Pro",
                hot: true,
              },
              {
                t: "Equipes",
                price: "R$ 79,90",
                per: "/mês",
                d: "Para times que criam juntos.",
                items: ["Tudo do Pro", "Até 5 pessoas", "Projetos compartilhados", "Suporte prioritário"],
                cta: "Falar sobre Equipes",
                hot: false,
              },
            ].map((p) => (
              <div
                key={p.t}
                className={`relative rounded-3xl border bg-[var(--surface)] p-6 ${
                  p.hot ? "border-[var(--accent)] shadow-md" : "border-[var(--border)]"
                }`}
              >
                {p.hot && (
                  <span className="absolute -top-3 left-6 rounded-full bg-[var(--accent)] px-3 py-1 text-xs font-bold uppercase tracking-wide text-white">
                    Mais popular
                  </span>
                )}
                <h3 className="font-display text-xl font-bold">{p.t}</h3>
                <p className="mt-3">
                  <span className="font-display text-3xl font-extrabold">{p.price}</span>{" "}
                  <span className="text-sm text-[var(--dim)]">{p.per}</span>
                </p>
                <p className="mt-1 text-sm text-[var(--dim)]">{p.d}</p>
                <ul className="mt-4 space-y-2 text-sm">
                  {p.items.map((item) => (
                    <li key={item} className="flex gap-2">
                      <span aria-hidden className="text-[var(--teal)]">✓</span>
                      {item}
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={() => onEnterChat()}
                  className={`mt-6 w-full rounded-full py-3 text-sm font-bold ${
                    p.hot
                      ? "bg-[var(--accent)] text-white hover:bg-[var(--accent-strong)]"
                      : "border border-[var(--border)] text-[var(--text)] hover:bg-[var(--surface-2)]"
                  }`}
                >
                  {p.cta}
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="border-t border-[var(--border)] bg-[var(--bg-soft)]">
          <div className="mx-auto max-w-4xl px-4 py-16">
            <h2 className="font-display text-3xl font-bold">Perguntas frequentes</h2>
            <div className="mt-6 space-y-3">
              {FAQS.map((f) => (
                <details
                  key={f.q}
                  className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-5 py-4"
                >
                  <summary className="cursor-pointer text-base font-semibold">
                    {f.q}
                  </summary>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{f.a}</p>
                </details>
              ))}
            </div>
            <div className="mt-12 text-center">
              <button
                type="button"
                onClick={() => onEnterChat()}
                className="rounded-full bg-[var(--accent)] px-8 py-4 text-base font-bold text-white shadow-md hover:bg-[var(--accent-strong)]"
              >
                Ir para IA
              </button>
              <p className="mt-3 text-sm text-[var(--dim)]">
                Sem cadastro. Abra, pergunte, crie.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--border)] px-4 py-8 text-center text-sm text-[var(--dim)]">
        Nova IA — sua assistente com mascote. Feita para conversar, programar e
        criar, com os modelos da casa ou com a sua própria IA.
      </footer>
    </div>
  );
}
