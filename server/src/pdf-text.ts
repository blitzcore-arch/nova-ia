/* Extração de texto de PDF em TypeScript puro (sem APIs de host):
   os fluxos de conteúdo de um PDF vêm comprimidos com FlateDecode
   (zlib/DEFLATE), então este módulo traz um descompressor DEFLATE
   (RFC 1951) próprio e um leitor dos operadores de texto Tj/TJ.
   Serve para PDFs com texto de verdade (relatórios, currículos,
   documentos gerados); PDF escaneado é imagem e não tem texto para
   extrair — quem chama deve avisar a pessoa nesse caso. */

/* ------------------------------------------------------------ base64 */

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function bytesToLatin1(bytes: Uint8Array): string {
  let out = "";
  const CHUNK = 8192;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return out;
}

function latin1ToBytes(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xff;
  return bytes;
}

/* ------------------------------------------------- DEFLATE (RFC 1951) */

class BitReader {
  bitPos = 0;
  constructor(private bytes: Uint8Array) {}
  read(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) {
      // Passou do fim dos dados: o fluxo não é DEFLATE válido. Sem este
      // corte, bits "zero" inventados fariam blocos vazios se repetir
      // para sempre (laço infinito em fluxo corrompido/não comprimido).
      if (this.bitPos >= this.bytes.length * 8) {
        throw new Error("fim inesperado dos dados DEFLATE");
      }
      const byte = this.bytes[this.bitPos >> 3] ?? 0;
      v |= ((byte >> (this.bitPos & 7)) & 1) << i;
      this.bitPos++;
    }
    return v;
  }
  alignByte(): void {
    this.bitPos = (this.bitPos + 7) & ~7;
  }
  readAlignedByte(): number {
    if (this.bitPos >= this.bytes.length * 8) {
      throw new Error("fim inesperado dos dados DEFLATE");
    }
    const b = this.bytes[this.bitPos >> 3] ?? 0;
    this.bitPos += 8;
    return b;
  }
}

interface Huffman {
  counts: number[];
  symbols: number[];
}

function buildHuffman(lengths: number[]): Huffman {
  const counts = new Array<number>(16).fill(0);
  for (const l of lengths) if (l > 0) counts[l] = (counts[l] ?? 0) + 1;
  counts[0] = 0;
  const offsets = new Array<number>(16).fill(0);
  for (let i = 1; i < 15; i++) {
    offsets[i + 1] = (offsets[i] ?? 0) + (counts[i] ?? 0);
  }
  const symbols = new Array<number>(lengths.length).fill(0);
  lengths.forEach((len, sym) => {
    if (len > 0) {
      const idx = offsets[len] ?? 0;
      symbols[idx] = sym;
      offsets[len] = idx + 1;
    }
  });
  return { counts, symbols };
}

function decodeSymbol(br: BitReader, h: Huffman): number {
  let code = 0;
  let first = 0;
  let index = 0;
  for (let len = 1; len < 16; len++) {
    code |= br.read(1);
    const count = h.counts[len] ?? 0;
    if (code - first < count) return h.symbols[index + (code - first)] ?? 0;
    index += count;
    first = (first + count) << 1;
    code <<= 1;
  }
  throw new Error("código Huffman inválido no DEFLATE");
}

const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67,
  83, 99, 115, 131, 163, 195, 227, 258,
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5,
  5, 5, 5, 0,
];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513,
  769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10,
  11, 11, 12, 12, 13, 13,
];
const CLEN_ORDER = [
  16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
];

function inflateBlock(
  br: BitReader,
  lit: Huffman,
  dist: Huffman,
  out: number[],
): void {
  for (;;) {
    const sym = decodeSymbol(br, lit);
    if (sym < 256) {
      out.push(sym);
    } else if (sym === 256) {
      return;
    } else {
      const li = sym - 257;
      if (li >= LENGTH_BASE.length) throw new Error("símbolo de comprimento inválido");
      const length = (LENGTH_BASE[li] ?? 0) + br.read(LENGTH_EXTRA[li] ?? 0);
      const dsym = decodeSymbol(br, dist);
      const distance = (DIST_BASE[dsym] ?? 0) + br.read(DIST_EXTRA[dsym] ?? 0);
      if (distance > out.length) throw new Error("distância DEFLATE inválida");
      let start = out.length - distance;
      for (let i = 0; i < length; i++) {
        out.push(out[start++] ?? 0);
      }
    }
  }
}

const MAX_INFLATE_OUTPUT = 24_000_000;
const MAX_INFLATE_BLOCKS = 100_000;

export function inflate(data: Uint8Array): Uint8Array {
  const br = new BitReader(data);
  const out: number[] = [];
  let last = 0;
  let blocks = 0;
  while (!last) {
    if (++blocks > MAX_INFLATE_BLOCKS) {
      throw new Error("blocos DEFLATE demais — fluxo inválido");
    }
    last = br.read(1);
    const type = br.read(2);
    if (type === 0) {
      br.alignByte();
      const len = br.readAlignedByte() | (br.readAlignedByte() << 8);
      br.readAlignedByte();
      br.readAlignedByte();
      for (let i = 0; i < len; i++) out.push(br.readAlignedByte());
    } else if (type === 1 || type === 2) {
      let lit: Huffman;
      let dist: Huffman;
      if (type === 1) {
        const litLengths = new Array<number>(288).fill(0);
        for (let i = 0; i < 144; i++) litLengths[i] = 8;
        for (let i = 144; i < 256; i++) litLengths[i] = 9;
        for (let i = 256; i < 280; i++) litLengths[i] = 7;
        for (let i = 280; i < 288; i++) litLengths[i] = 8;
        lit = buildHuffman(litLengths);
        dist = buildHuffman(new Array<number>(30).fill(5));
      } else {
        const hlit = br.read(5) + 257;
        const hdist = br.read(5) + 1;
        const hclen = br.read(4) + 4;
        const clenLengths = new Array<number>(19).fill(0);
        for (let i = 0; i < hclen; i++) {
          const idx = CLEN_ORDER[i] ?? 0;
          clenLengths[idx] = br.read(3);
        }
        const clen = buildHuffman(clenLengths);
        const lengths = new Array<number>(hlit + hdist).fill(0);
        let i = 0;
        while (i < lengths.length) {
          const sym = decodeSymbol(br, clen);
          if (sym < 16) {
            lengths[i++] = sym;
          } else if (sym === 16) {
            const prev = lengths[i - 1] ?? 0;
            const rep = 3 + br.read(2);
            for (let k = 0; k < rep; k++) lengths[i++] = prev;
          } else if (sym === 17) {
            const rep = 3 + br.read(3);
            for (let k = 0; k < rep; k++) lengths[i++] = 0;
          } else {
            const rep = 11 + br.read(7);
            for (let k = 0; k < rep; k++) lengths[i++] = 0;
          }
        }
        lit = buildHuffman(lengths.slice(0, hlit));
        dist = buildHuffman(lengths.slice(hlit));
      }
      inflateBlock(br, lit, dist, out);
    } else {
      throw new Error("tipo de bloco DEFLATE inválido");
    }
    if (out.length > MAX_INFLATE_OUTPUT) {
      throw new Error("conteúdo descomprimido grande demais");
    }
  }
  return new Uint8Array(out);
}

/** Descomprime um fluxo zlib (cabeçalho de 2 bytes + DEFLATE) ou DEFLATE puro. */
export function inflateZlib(data: Uint8Array): Uint8Array | null {
  if (data.length >= 2) {
    try {
      return inflate(data.subarray(2));
    } catch {
      // tenta DEFLATE puro abaixo
    }
  }
  try {
    return inflate(data);
  } catch {
    return null;
  }
}

/* -------------------------------------------------------- texto do PDF */

function decodePdfLiteral(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i] ?? "";
    if (ch === "\\" && i + 1 < raw.length) {
      const next = raw[i + 1] ?? "";
      if (next === "n") { out += "\n"; i++; }
      else if (next === "r") { out += "\r"; i++; }
      else if (next === "t") { out += "\t"; i++; }
      else if (next === "(" || next === ")" || next === "\\") { out += next; i++; }
      else if (/[0-7]/.test(next)) {
        let oct = next;
        i++;
        for (let k = 0; k < 2 && i + 1 < raw.length && /[0-7]/.test(raw[i + 1] ?? ""); k++) {
          oct += raw[i + 1];
          i++;
        }
        out += String.fromCharCode(parseInt(oct, 8));
      } else {
        out += next;
        i++;
      }
    } else {
      out += ch;
    }
  }
  return out;
}

function decodePdfHex(hex: string): string {
  const clean = hex.replace(/[^0-9a-fA-F]/g, "");
  const bytes: number[] = [];
  for (let i = 0; i + 1 < clean.length; i += 2) {
    bytes.push(parseInt(clean.slice(i, i + 2), 16));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode(((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0));
    }
    return out;
  }
  return bytes.map((b) => String.fromCharCode(b)).join("");
}

function extractTextFromContentStream(stream: string): string {
  const pieces: string[] = [];
  const tokenRe = /\((?:\\.|[^\\()])*\)|<([0-9a-fA-F\s]+)>|\b(Tj|TJ|'|"|Td|TD|T\*|ET)\b/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(stream)) !== null) {
    const tok = m[0];
    if (tok.startsWith("(")) {
      pieces.push(decodePdfLiteral(tok.slice(1, -1)));
    } else if (tok.startsWith("<") && m[1] !== undefined) {
      pieces.push(decodePdfHex(m[1]));
    } else if (tok === "Td" || tok === "TD" || tok === "T*" || tok === "ET") {
      pieces.push("\n");
    }
  }
  return pieces.join(" ");
}

export function extractPdfText(bytes: Uint8Array): string {
  const latin = bytesToLatin1(bytes);
  const chunks: string[] = [];
  const streamRe = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = streamRe.exec(latin)) !== null) {
    const start = m.index + m[0].length;
    const end = latin.indexOf("endstream", start);
    if (end < 0) break;
    const rawBytes = latin1ToBytes(latin.slice(start, end));
    const inflated = inflateZlib(rawBytes);
    const decoded = inflated ? bytesToLatin1(inflated) : latin.slice(start, end);
    if (decoded.includes("Tj") || decoded.includes("TJ")) {
      chunks.push(extractTextFromContentStream(decoded));
    }
    streamRe.lastIndex = end + 9;
  }
  return chunks
    .join("\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractPdfTextFromBase64(dataBase64: string): string {
  return extractPdfText(base64ToBytes(dataBase64));
}
