// Página-presente dos 5 anos (/nos/<código>). Aqui ficam só os formatos e a
// limpeza dos dados: nada de banco nem de segredo, então serve tanto pro
// servidor quanto pro navegador.

export type Foto = { path: string; mini: string; w: number; h: number };
export type Foco = 'topo' | 'meio' | 'base';

export type Bloco =
  | { id: string; tipo: 'foto'; foto: Foto; foco: Foco; legenda: string; data: string; historia: string }
  | { id: string; tipo: 'texto'; titulo: string; texto: string }
  | { id: string; tipo: 'quiz'; pergunta: string; opcoes: { texto: string; reacao: string; certa: boolean }[] }
  | { id: string; tipo: 'raspadinha'; chamada: string; recado: string; foto: Foto | null }
  | { id: string; tipo: 'roleta'; titulo: string; opcoes: string[] };

export type TipoBloco = Bloco['tipo'];

// Fundo com a foto do momento e força do paralax. Tudo em 0 a 100, menos o
// desfoque, que é em pixels.
export type Fundo = { foto: boolean; desfoque: number; escuro: number; roxo: number; paralaxe: number; sensor: boolean };
export const FUNDO_PADRAO: Fundo = { foto: true, desfoque: 18, escuro: 45, roxo: 70, paralaxe: 60, sensor: true };
// O escuro tem um mínimo pra o texto branco continuar legível.
export const FUNDO_LIMITES = { desfoque: [0, 50], escuro: [25, 85], roxo: [0, 100], paralaxe: [0, 100] } as const;

// Música de fundo. `inicio` é o segundo em que ela começa a tocar.
// `volume` vai de 5 a 100, onde 100 é o volume original do arquivo.
export type Musica = { path: string; nome: string; inicio: number; volume: number };
export const VOLUME_PADRAO = 45;

// O ouvido percebe volume em curva: sem isto, metade da barra ainda soa alto.
export function amplitudeDoVolume(volume: number): number {
  return Math.pow(volume / 100, 2);
}

export type CincoAnos = {
  codigo: string;
  versao: number;
  paraQuem: string;
  deQuem: string;
  titulo: string;
  aviso: string;
  senha: string;
  dica: string;
  fundo: Fundo;
  musica: Musica | null;
  blocos: Bloco[];
  carta: { titulo: string; texto: string; assinatura: string };
};

// O que vai pro navegador dela, só depois da senha: sem a senha e com os
// endereços temporários das fotos no lugar dos caminhos.
export type DadosPagina = Pick<CincoAnos, 'paraQuem' | 'deQuem' | 'titulo' | 'aviso' | 'fundo' | 'musica' | 'blocos' | 'carta'>;

// Recadinho embaixo do título da capa. Em branco, não aparece.
export const AVISO_PADRAO = 'clica nas fotos tá?';

export const LIMITE_BLOCOS = 200;
export const BUCKET_FOTOS = 'nos-fotos';
export const BUCKET_MUSICA = 'nos-musica';
export const LIMITE_MUSICA_MB = 30;

const txt = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const PATH_OK = /^[a-z0-9/-]+\.(webp|jpg)$/;

export function limparFoto(v: unknown): Foto | null {
  const f = v as Partial<Foto> | null;
  if (!f || typeof f.path !== 'string' || typeof f.mini !== 'string') return null;
  if (!PATH_OK.test(f.path) || !PATH_OK.test(f.mini)) return null;
  const w = Number(f.w);
  const h = Number(f.h);
  if (!(w > 0) || !(h > 0)) return null;
  return { path: f.path, mini: f.mini, w: Math.round(w), h: Math.round(h) };
}

function limparBloco(v: unknown): Bloco | null {
  const b = v as Record<string, unknown> | null;
  if (!b || typeof b !== 'object') return null;
  const id = txt(b.id, 40);
  if (!id) return null;
  switch (b.tipo) {
    case 'foto': {
      const foto = limparFoto(b.foto);
      if (!foto) return null;
      const foco: Foco = b.foco === 'topo' || b.foco === 'base' ? b.foco : 'meio';
      return { id, tipo: 'foto', foto, foco, legenda: txt(b.legenda, 90), data: txt(b.data, 40), historia: txt(b.historia, 3000) };
    }
    case 'texto':
      return { id, tipo: 'texto', titulo: txt(b.titulo, 120), texto: txt(b.texto, 3000) };
    case 'quiz': {
      const lista = Array.isArray(b.opcoes) ? b.opcoes.slice(0, 5) : [];
      return {
        id,
        tipo: 'quiz',
        pergunta: txt(b.pergunta, 200),
        opcoes: lista.map((o) => ({ texto: txt(o?.texto, 100), reacao: txt(o?.reacao, 240), certa: o?.certa === true }))
      };
    }
    case 'raspadinha':
      return { id, tipo: 'raspadinha', chamada: txt(b.chamada, 120), recado: txt(b.recado, 300), foto: limparFoto(b.foto) };
    case 'roleta': {
      const lista = Array.isArray(b.opcoes) ? b.opcoes.slice(0, 10) : [];
      return { id, tipo: 'roleta', titulo: txt(b.titulo, 120), opcoes: lista.map((o) => txt(o, 60)) };
    }
    default:
      return null;
  }
}

export function limparFundo(v: unknown): Fundo {
  const f = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const num = (c: keyof typeof FUNDO_LIMITES) => {
    const [min, max] = FUNDO_LIMITES[c];
    const n = f[c];
    return typeof n === 'number' && Number.isFinite(n) ? Math.round(Math.min(max, Math.max(min, n))) : FUNDO_PADRAO[c];
  };
  return {
    foto: typeof f.foto === 'boolean' ? f.foto : FUNDO_PADRAO.foto,
    desfoque: num('desfoque'),
    escuro: num('escuro'),
    roxo: num('roxo'),
    paralaxe: num('paralaxe'),
    sensor: typeof f.sensor === 'boolean' ? f.sensor : FUNDO_PADRAO.sensor
  };
}

export function limparMusica(v: unknown): Musica | null {
  const m = v as Partial<Musica> | null;
  if (!m || typeof m.path !== 'string' || !/^[a-z0-9/-]+\.(mp3|m4a)$/.test(m.path)) return null;
  const inicio = Number(m.inicio);
  const volume = typeof m.volume === 'number' && Number.isFinite(m.volume) ? Math.round(Math.min(100, Math.max(5, m.volume))) : VOLUME_PADRAO;
  return { path: m.path, volume, nome: txt(m.nome, 120), inicio: Number.isFinite(inicio) && inicio > 0 ? Math.round(Math.min(inicio, 3600) * 10) / 10 : 0 };
}

export function limparCincoAnos(v: unknown, codigo: string): CincoAnos {
  const c = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const carta = (c.carta && typeof c.carta === 'object' ? c.carta : {}) as Record<string, unknown>;
  const versao = Number(c.versao);
  return {
    codigo,
    versao: Number.isInteger(versao) && versao > 0 ? versao : 0,
    paraQuem: txt(c.paraQuem, 40),
    deQuem: txt(c.deQuem, 40),
    titulo: txt(c.titulo, 90),
    aviso: typeof c.aviso === 'string' ? txt(c.aviso, 80) : AVISO_PADRAO,
    senha: txt(c.senha, 60),
    dica: txt(c.dica, 160),
    fundo: limparFundo(c.fundo),
    musica: limparMusica(c.musica),
    blocos: (Array.isArray(c.blocos) ? c.blocos : [])
      .slice(0, LIMITE_BLOCOS)
      .map(limparBloco)
      .filter((b): b is Bloco => b !== null),
    carta: { titulo: txt(carta.titulo, 90), texto: txt(carta.texto, 12000), assinatura: txt(carta.assinatura, 60) }
  };
}

// "01/01/2022", "01 01 2022" e "01012022" valem a mesma coisa; maiúscula e
// acento também não importam.
export function normalizarSenha(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function fotosDe(blocos: Bloco[]): Foto[] {
  return blocos.flatMap((b) => ((b.tipo === 'foto' || b.tipo === 'raspadinha') && b.foto ? [b.foto] : []));
}

// Bloco ainda sem conteúdo não aparece pra ela.
export function blocoPronto(b: Bloco): boolean {
  if (b.tipo === 'foto') return true;
  if (b.tipo === 'texto') return Boolean(b.titulo.trim() || b.texto.trim());
  if (b.tipo === 'quiz') return Boolean(b.pergunta.trim()) && b.opcoes.filter((o) => o.texto.trim()).length >= 2;
  if (b.tipo === 'raspadinha') return Boolean(b.recado.trim() || b.foto);
  return b.opcoes.filter((o) => o.trim()).length >= 2;
}
