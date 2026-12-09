import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";

/* Visualizador de imagem em tela cheia: abre a imagem gerada grande,
   com zoom pelos botões +/−, pela rodinha do mouse, pela pinça no
   celular e por toque duplo/clique duplo; com zoom, dá para arrastar
   para passear pela imagem. Fecha no X, no fundo ou com Esc. */
export function ImageLightbox({
  url,
  alt,
  onClose,
}: {
  url: string;
  alt: string;
  onClose: () => void;
}) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const scaleRef = useRef(1);
  useEffect(() => {
    scaleRef.current = scale;
  }, [scale]);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ dist: number; scale: number } | null>(null);
  const dragRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const lastTapRef = useRef(0);

  const applyZoom = useCallback((next: number) => {
    const clamped = Math.min(5, Math.max(1, next));
    setScale(clamped);
    if (clamped === 1) setOffset({ x: 0, y: 0 });
  }, []);

  const zoomBy = useCallback(
    (factor: number) => applyZoom(scale * factor),
    [applyZoom, scale],
  );

  const reset = useCallback(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  /* Esc fecha; trava a rolagem da página enquanto o visualizador está aberto. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "+" || e.key === "=") applyZoom(scale * 1.25);
      if (e.key === "-") applyZoom(scale / 1.25);
      if (e.key === "0") reset();
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose, applyZoom, reset, scale]);

  /* Rodinha do mouse dá zoom (precisa de listener não-passivo p/ travar o scroll). */
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const next = Math.min(
        5,
        Math.max(1, scaleRef.current * (e.deltaY < 0 ? 1.12 : 1 / 1.12)),
      );
      setScale(next);
      if (next === 1) setOffset({ x: 0, y: 0 });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const onPointerDown = (e: ReactPointerEvent) => {
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      if (a && b) {
        pinchRef.current = {
          dist: Math.hypot(a.x - b.x, a.y - b.y),
          scale,
        };
      }
      dragRef.current = null;
    } else if (pointersRef.current.size === 1) {
      dragRef.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
      if (scale > 1) setDragging(true);
      /* Toque duplo alterna o zoom (o clique duplo do mouse usa onDoubleClick). */
      const now = Date.now();
      if (e.pointerType === "touch" && now - lastTapRef.current < 320) {
        if (scale > 1) reset();
        else applyZoom(2.5);
        lastTapRef.current = 0;
      } else {
        lastTapRef.current = now;
      }
    }
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2 && pinchRef.current) {
      const [a, b] = [...pointersRef.current.values()];
      if (a && b && pinchRef.current.dist > 0) {
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        applyZoom(pinchRef.current.scale * (dist / pinchRef.current.dist));
      }
      return;
    }
    if (dragRef.current && scale > 1) {
      setOffset({
        x: dragRef.current.ox + (e.clientX - dragRef.current.x),
        y: dragRef.current.oy + (e.clientY - dragRef.current.y),
      });
    }
  };

  const endPointer = (e: ReactPointerEvent) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;
    if (pointersRef.current.size === 0) {
      dragRef.current = null;
      setDragging(false);
    }
  };

  const zoomed = scale > 1;

  return (
    <div
      className="fixed inset-0 z-[80] flex flex-col bg-black/92"
      role="dialog"
      aria-modal="true"
      aria-label="Imagem ampliada"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Barra de controles */}
      <div className="flex items-center gap-2 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2 sm:px-5">
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-white/85" title={alt}>
          {alt}
        </span>
        <span
          className="shrink-0 rounded-full bg-white/12 px-2.5 py-1 text-xs font-bold text-white tabular-nums"
          aria-live="polite"
          aria-label={`Zoom atual: ${Math.round(scale * 100)} por cento`}
        >
          {Math.round(scale * 100)}%
        </span>
        <button
          type="button"
          onClick={() => zoomBy(1 / 1.4)}
          disabled={scale <= 1}
          aria-label="Diminuir zoom"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/12 text-white hover:bg-white/25 disabled:opacity-40"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><path d="M5 12h14" /></svg>
        </button>
        <button
          type="button"
          onClick={() => zoomBy(1.4)}
          disabled={scale >= 5}
          aria-label="Aumentar zoom"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/12 text-white hover:bg-white/25 disabled:opacity-40"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><path d="M12 5v14M5 12h14" /></svg>
        </button>
        <button
          type="button"
          onClick={reset}
          disabled={!zoomed}
          aria-label="Voltar ao tamanho normal"
          className="flex h-10 shrink-0 items-center justify-center rounded-full bg-white/12 px-3.5 text-[13px] font-bold text-white hover:bg-white/25 disabled:opacity-40"
        >
          100%
        </button>
        <a
          href={url}
          download="nova-imagem.png"
          aria-label="Baixar imagem"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/12 text-white hover:bg-white/25"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 3v12m0 0 4.5-4.5M12 15 7.5 10.5M4 20h16" /></svg>
        </a>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar imagem ampliada"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-black hover:bg-white/85"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
      </div>

      {/* Palco da imagem: pinça, arrastar e toque duplo acontecem aqui */}
      <div
        ref={stageRef}
        className="flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden px-3 pb-2"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onDoubleClick={() => (zoomed ? reset() : applyZoom(2.5))}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <img
          src={url}
          alt={alt}
          draggable={false}
          className="max-h-full max-w-full select-none rounded-xl object-contain shadow-2xl"
          style={{
            transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
            cursor: zoomed ? (dragging ? "grabbing" : "grab") : "zoom-in",
          }}
        />
      </div>

      <p className="px-4 pb-[max(0.9rem,env(safe-area-inset-bottom))] text-center text-xs text-white/60">
        {zoomed
          ? "Arraste para passear pela imagem · toque duplo ou botão 100% para voltar"
          : "Use os botões + e −, a pinça ou o toque duplo para dar zoom"}
      </p>
    </div>
  );
}
