import { useEffect, useRef, useState } from "react";
import mascotUrl from "./assets/mascot.webp";

/**
 * The Nova star mascot, alive: the character image itself breathes
 * (squash & stretch), bobs and sways; sparkles twinkle around it; tapping it
 * makes it squish happily and cycle a speech phrase.
 */

const PHRASES = [
  "Oi! Eu sou a Nova ✦",
  "Pode perguntar, eu respondo!",
  "Quer código, imagem ou um plano?",
  "Conecte sua IA em Configurações ⚙",
  "Estou pronta quando você estiver!",
];

export type MascotMood = "idle" | "thinking" | "celebrate" | "sleep";

export function Mascot({
  size = 180,
  animated = true,
  thinking = false,
  mood = "idle",
  withBubble = false,
  onPoke,
}: {
  size?: number;
  animated?: boolean;
  thinking?: boolean;
  mood?: MascotMood;
  withBubble?: boolean;
  onPoke?: () => void;
}) {
  const [pokeKey, setPokeKey] = useState(0);
  const [phraseIdx, setPhraseIdx] = useState(0);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (!withBubble) return;
    const id = window.setInterval(
      () => setPhraseIdx((v) => (v + 1) % PHRASES.length),
      5200,
    );
    return () => window.clearInterval(id);
  }, [withBubble]);

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  const poke = () => {
    setPokeKey((k) => k + 1);
    setPhraseIdx((v) => (v + 1) % PHRASES.length);
    onPoke?.();
  };

  const effectiveMood: MascotMood = thinking ? "thinking" : mood;
  const imgClass = !animated
    ? "mascot-still"
    : effectiveMood === "thinking"
      ? "mascot-thinking"
      : effectiveMood === "celebrate"
        ? "mascot-celebrate"
        : effectiveMood === "sleep"
          ? "mascot-sleep"
          : "mascot-alive";

  return (
    <div
      className="relative inline-flex flex-col items-center"
      style={{ width: size }}
    >
      {withBubble && (
        <div
          className="mb-2 max-w-[230px] rounded-2xl rounded-bl-sm border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-center text-[13px] font-medium text-[var(--text)] shadow-sm"
          aria-live="polite"
        >
          {effectiveMood === "sleep"
            ? "Zzz… estou cochilando. Toque em mim pra acordar!"
            : effectiveMood === "celebrate"
              ? "Oba! Deu certo!"
              : PHRASES[phraseIdx]}
        </div>
      )}
      {effectiveMood === "sleep" && animated && (
        <span aria-hidden className="pointer-events-none absolute right-[8%] top-0 z-10 font-display font-bold text-[var(--teal)]">
          <span className="mascot-zzz inline-block text-[0.9em]">z</span>{" "}
          <span className="mascot-zzz-2 inline-block text-[1.15em]">z</span>{" "}
          <span className="mascot-zzz-3 inline-block text-[1.45em]">Z</span>
        </span>
      )}
      <button
        type="button"
        onClick={poke}
        aria-label="Interagir com a mascote Nova"
        className="relative block cursor-pointer rounded-full p-0"
        style={{ width: size, height: size, minHeight: size }}
      >
        <span
          aria-hidden
          className="mascot-sparkle absolute left-[6%] top-[10%] z-10 text-[var(--accent)]"
        >
          <Sparkle size={size * 0.11} />
        </span>
        <span
          aria-hidden
          className="mascot-sparkle-2 absolute right-[4%] top-[26%] z-10 text-[var(--teal)]"
        >
          <Sparkle size={size * 0.08} />
        </span>
        <span
          key={pokeKey}
          className={pokeKey > 0 ? "mascot-poke block" : "block"}
          style={{ width: size, height: size }}
        >
          <img
            src={mascotUrl}
            alt="Nova, a mascote estrela da Nova IA"
            width={size}
            height={size}
            draggable={false}
            className={`${imgClass} block select-none rounded-full object-cover`}
            style={{
              width: size,
              height: size,
              boxShadow: "0 18px 40px -18px rgba(200, 116, 0, 0.55)",
            }}
          />
        </span>
      </button>
    </div>
  );
}

export function MiniMascot({
  size = 30,
  animated = true,
  mood = "idle",
}: {
  size?: number;
  animated?: boolean;
  mood?: MascotMood;
}) {
  const cls = !animated
    ? ""
    : mood === "celebrate"
      ? "mascot-celebrate"
      : mood === "sleep"
        ? "mascot-sleep"
        : mood === "thinking"
          ? "mascot-thinking"
          : "mascot-bob";
  return (
    <img
      src={mascotUrl}
      alt=""
      aria-hidden
      width={size}
      height={size}
      draggable={false}
      className={`${cls} inline-block select-none rounded-full object-cover`}
      style={{ width: size, height: size }}
    />
  );
}

function Sparkle({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden
    >
      <path d="M12 1c.9 6.8 4.2 10.1 11 11-6.8.9-10.1 4.2-11 11-.9-6.8-4.2-10.1-11-11C7.8 11.1 11.1 7.8 12 1z" />
    </svg>
  );
}
