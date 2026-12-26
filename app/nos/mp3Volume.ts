// Baixa o volume de um MP3 mexendo só no campo "global gain" de cada quadro
// (o mesmo truque do programa mp3gain): não recomprime, não perde qualidade e
// funciona até no iPhone, que ignora o volume definido pela página.
// Cada passo vale 1,5 dB. Devolve null se o arquivo não for um MP3 comum.

const TAXAS_1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const TAXAS_2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const FREQ = [44100, 48000, 32000];

export function baixarVolumeMp3(original: Uint8Array, amplitude: number): Uint8Array<ArrayBuffer> | null {
  const passos = Math.round((-20 * Math.log10(Math.max(0.001, amplitude))) / 1.50515);
  const b = new Uint8Array(original);
  let p = 0;
  // Pula a etiqueta ID3 do começo (título, capa…).
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) {
    p = 10 + ((b[6] & 127) << 21) + ((b[7] & 127) << 14) + ((b[8] & 127) << 7) + (b[9] & 127);
  }
  let quadros = 0;
  while (p + 40 < b.length) {
    const tamanho = tamanhoDoQuadro(b, p);
    if (!tamanho) {
      p++;
      continue;
    }
    // Só vale se depois dele vier outro quadro (ou o fim do arquivo).
    if (p + tamanho + 4 < b.length && !tamanhoDoQuadro(b, p + tamanho) && quadros === 0) {
      p++;
      continue;
    }
    const mpeg1 = ((b[p + 1] >> 3) & 3) === 3;
    const mono = b[p + 3] >> 6 === 3;
    const canais = mono ? 1 : 2;
    const comCrc = !(b[p + 1] & 1);
    const lado = p + 4 + (comCrc ? 2 : 0);
    let bit = mpeg1 ? 9 + (mono ? 5 : 3) + 4 * canais : 8 + (mono ? 1 : 2);
    for (let g = 0; g < (mpeg1 ? 2 : 1) * canais; g++) {
      const ganho = lerByte(b, lado, bit + 21);
      if (ganho > 0) gravarByte(b, lado, bit + 21, Math.max(1, ganho - passos));
      bit += mpeg1 ? 59 : 63;
    }
    if (comCrc) refazerCrc(b, p, mpeg1 ? (mono ? 17 : 32) : mono ? 9 : 17);
    quadros++;
    p += tamanho;
  }
  return quadros > 20 ? b : null;
}

function tamanhoDoQuadro(b: Uint8Array, p: number): number {
  if (b[p] !== 0xff || (b[p + 1] & 0xe0) !== 0xe0) return 0;
  const versao = (b[p + 1] >> 3) & 3; // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
  const camada = (b[p + 1] >> 1) & 3; // 1 = Layer III
  const taxa = b[p + 2] >> 4;
  const f = (b[p + 2] >> 2) & 3;
  if (versao === 1 || camada !== 1 || taxa === 0 || taxa === 15 || f === 3) return 0;
  const hz = FREQ[f] / (versao === 3 ? 1 : versao === 2 ? 2 : 4);
  const kbps = (versao === 3 ? TAXAS_1 : TAXAS_2)[taxa];
  return Math.floor(((versao === 3 ? 144000 : 72000) * kbps) / hz) + ((b[p + 2] >> 1) & 1);
}

function lerByte(b: Uint8Array, base: number, bit: number): number {
  const i = base + (bit >> 3);
  return (((b[i] << 8) | b[i + 1]) >> (8 - (bit & 7))) & 255;
}

function gravarByte(b: Uint8Array, base: number, bit: number, v: number) {
  const i = base + (bit >> 3);
  const d = 8 - (bit & 7);
  const par = (((b[i] << 8) | b[i + 1]) & ~(255 << d)) | (v << d);
  b[i] = (par >> 8) & 255;
  b[i + 1] = par & 255;
}

function refazerCrc(b: Uint8Array, p: number, lado: number) {
  let crc = 0xffff;
  const somar = (v: number) => {
    crc ^= v << 8;
    for (let k = 0; k < 8; k++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x8005) & 0xffff : (crc << 1) & 0xffff;
  };
  somar(b[p + 2]);
  somar(b[p + 3]);
  for (let k = 0; k < lado; k++) somar(b[p + 6 + k]);
  b[p + 4] = crc >> 8;
  b[p + 5] = crc & 255;
}
