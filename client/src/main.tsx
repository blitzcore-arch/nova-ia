import { spaceQueryClient } from "@hatch/space-sdk/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import mascotUrl from "./assets/mascot.webp";
import "./theme.css";

/* Instalar como app (PWA): o manifesto é montado aqui, apontando para o
   ícone da mascote já embutido no pacote, para a Nova poder ser instalada
   na tela inicial e abrir em tela cheia (display: standalone). */
try {
  const iconUrl = new URL(mascotUrl, document.baseURI).href;
  const manifest = {
    name: "Nova IA",
    short_name: "Nova",
    description:
      "A Nova: assistente de IA com chat, programação com prévia ao vivo, imagens e arquivos.",
    start_url: ".",
    scope: ".",
    display: "standalone",
    orientation: "portrait",
    background_color: "#fbf5ec",
    theme_color: "#e8930c",
    icons: [
      { src: iconUrl, sizes: "512x512", type: "image/webp", purpose: "any" },
      { src: iconUrl, sizes: "192x192", type: "image/webp", purpose: "any" },
    ],
  };
  const blob = new Blob([JSON.stringify(manifest)], {
    type: "application/manifest+json",
  });
  const link = document.createElement("link");
  link.rel = "manifest";
  link.href = URL.createObjectURL(blob);
  document.head.appendChild(link);
  const touch = document.createElement("link");
  touch.rel = "apple-touch-icon";
  touch.href = iconUrl;
  document.head.appendChild(touch);
} catch {
  // sem manifesto neste navegador: a Nova continua funcionando na aba
}

const rootEl = document.querySelector<HTMLElement>("[data-generated-space-root]");
if (!rootEl) {
  throw new Error("missing generated space root element");
}

// If you edit this file: keep `<QueryClientProvider client={spaceQueryClient}>`
// wrapping the app (every space shares the SDK's QueryClient), and keep
// BOTH the `hatch-space-root` class AND the `data-hatch-space-root`
// attribute on the outer div. The SDK styles select on
// `.hatch-space-root[data-hatch-space-root]` to apply mobile safe-area
// insets (notches, gesture bars, etc.), correct viewport sizing, and the
// hosting header/chrome offsets — dropping either breaks layout silently.
createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={spaceQueryClient}>
      <div className="hatch-space-root" data-hatch-space-root>
        <App />
      </div>
    </QueryClientProvider>
  </StrictMode>,
);
