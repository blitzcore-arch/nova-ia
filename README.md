# Nova IA

Assistente de IA em português com mascote animado, página de apresentação e chat no estilo Muse/Claude.

## Recursos

- Chat com modos: Conversar, Programar, Criar imagem, Criar vídeo, Gerar arquivo (PDF, Word, TXT, Markdown, HTML, CSV, JSON) e Automatizar
- Conexão com IAs por chave de API (OpenAI, Claude, Gemini, Grok, OpenRouter ou endpoint personalizado), com várias chaves salvas, teste de conexão e seletor no chat
- Projeto ao vivo no modo Programar: prévia rodando dentro da conversa, edição de código, histórico de versões e publicação interna
- Galeria de imagens com visualização ampliada e zoom
- Análise de anexos (texto, PDF e imagem), comparação de IAs lado a lado, memória da Nova e modo de voz
- Botão de parar para cancelar a geração a qualquer momento

## Estrutura

- `client/` — interface (React + TypeScript)
- `server/` — servidor e ações (TypeScript)
- `drizzle/` — migrações do banco de dados

> Observação: esta versão foi desenvolvida dentro da plataforma Muse e usa serviços dela (banco de dados, armazenamento de arquivos e o motor local da Nova). Para rodar de forma independente, é preciso adaptar essas partes para serviços próprios e conectar uma chave de API de um provedor de IA.
