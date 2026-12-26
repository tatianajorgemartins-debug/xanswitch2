// Página-presente dos 5 anos: banco, fotos e senha. Só roda no servidor.
//
// O conteúdo fica numa chave de site_settings (não precisa de migração). As
// fotos ficam num bucket PRIVADO: o endereço que o navegador recebe vale só
// por algumas horas, e só é gerado pra quem já passou pela senha.
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getSiteSetting, setSiteSetting } from './db';
import {
  BUCKET_FOTOS,
  BUCKET_MUSICA,
  LIMITE_MUSICA_MB,
  blocoPronto,
  fotosDe,
  limparCincoAnos,
  normalizarSenha,
  type CincoAnos,
  type DadosPagina,
  type Foto
} from './cincoAnos';

const CHAVE = 'cinco_anos';
const VALIDADE_FOTOS = 60 * 60 * 12;

let cliente: SupabaseClient | null = null;
function storage() {
  if (!cliente) {
    cliente = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { persistSession: false }
    });
  }
  return cliente.storage;
}

function novoCodigo(): string {
  const letras = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from({ length: 12 }, () => letras[randomInt(letras.length)]).join('');
}

export async function lerCincoAnos(): Promise<CincoAnos | null> {
  const bruto = await getSiteSetting(CHAVE);
  if (!bruto) return null;
  const v = JSON.parse(bruto) as { codigo?: unknown };
  return typeof v.codigo === 'string' ? limparCincoAnos(v, v.codigo) : null;
}

// Na primeira visita ao painel, cria a página vazia com o link secreto.
export async function lerOuCriarCincoAnos(): Promise<CincoAnos> {
  const atual = await lerCincoAnos();
  if (atual) return atual;
  const nova = limparCincoAnos({ titulo: 'Cinco anos de nós dois' }, novoCodigo());
  await setSiteSetting(CHAVE, JSON.stringify(nova));
  return nova;
}

// Grava só se ninguém gravou antes (painel aberto no celular e no PC ao
// mesmo tempo). Devolve a versão nova, ou null se estava desatualizado.
export async function gravarCincoAnos(entrada: unknown, versaoBase: number): Promise<number | null> {
  const atual = await lerOuCriarCincoAnos();
  if (atual.versao !== versaoBase) return null;
  const nova = { ...limparCincoAnos(entrada, atual.codigo), versao: atual.versao + 1 };
  await setSiteSetting(CHAVE, JSON.stringify(nova));

  // Fotos que saíram da página são apagadas do Storage.
  const usadas = new Set(fotosDe(nova.blocos).map((f) => f.path));
  const sobrando = fotosDe(atual.blocos).filter((f) => !usadas.has(f.path));
  if (sobrando.length) {
    await storage()
      .from(BUCKET_FOTOS)
      .remove(sobrando.flatMap((f) => [f.path, f.mini]))
      .catch((err) => console.error('[cinco-anos] apagar fotos:', err));
  }
  if (atual.musica && atual.musica.path !== nova.musica?.path) {
    await storage()
      .from(BUCKET_MUSICA)
      .remove([atual.musica.path])
      .catch((err) => console.error('[cinco-anos] apagar música:', err));
  }
  return nova.versao;
}

async function garantirBucket(nome: string, fileSizeLimit: string, allowedMimeTypes: string[]): Promise<void> {
  const { data } = await storage().getBucket(nome);
  if (data) return;
  const { error } = await storage().createBucket(nome, { public: false, fileSizeLimit, allowedMimeTypes });
  if (error && !/exist/i.test(error.message)) throw new Error(`Falha ao criar o espaço dos arquivos: ${error.message}`);
}

export type Ticket = { path: string; token: string };

export async function autorizarFoto(ext: 'webp' | 'jpg'): Promise<{ grande: Ticket; mini: Ticket }> {
  await garantirBucket(BUCKET_FOTOS, '15MB', ['image/webp', 'image/jpeg']);
  const base = `fotos/${Date.now()}-${novoCodigo()}`;
  const [grande, mini] = await Promise.all(
    [`${base}.${ext}`, `${base}-mini.${ext}`].map(async (path) => {
      const { data, error } = await storage().from(BUCKET_FOTOS).createSignedUploadUrl(path);
      if (error || !data) throw new Error(`Falha ao autorizar o envio: ${error?.message ?? 'erro desconhecido'}`);
      return { path: data.path, token: data.token };
    })
  );
  return { grande, mini };
}

export async function autorizarMusica(ext: 'mp3' | 'm4a'): Promise<Ticket> {
  await garantirBucket(BUCKET_MUSICA, `${LIMITE_MUSICA_MB}MB`, ['audio/mpeg', 'audio/mp4']);
  const { data, error } = await storage()
    .from(BUCKET_MUSICA)
    .createSignedUploadUrl(`musica/${Date.now()}-${novoCodigo()}.${ext}`);
  if (error || !data) throw new Error(`Falha ao autorizar o envio: ${error?.message ?? 'erro desconhecido'}`);
  return { path: data.path, token: data.token };
}

// Se a música falhar, a página abre sem som em vez de não abrir.
export async function enderecoMusica(path: string | undefined): Promise<string | null> {
  if (!path) return null;
  const { data, error } = await storage().from(BUCKET_MUSICA).createSignedUrl(path, VALIDADE_FOTOS);
  if (error || !data) {
    console.error('[cinco-anos] abrir música:', error?.message);
    return null;
  }
  return data.signedUrl;
}

export async function enderecosTemporarios(paths: string[]): Promise<Record<string, string>> {
  if (!paths.length) return {};
  const { data, error } = await storage().from(BUCKET_FOTOS).createSignedUrls(paths, VALIDADE_FOTOS);
  if (error || !data) throw new Error(`Falha ao abrir as fotos: ${error?.message ?? 'erro desconhecido'}`);
  return Object.fromEntries(data.filter((d) => d.path && d.signedUrl).map((d) => [d.path as string, d.signedUrl as string]));
}

export async function montarPagina(c: CincoAnos): Promise<DadosPagina> {
  const blocos = c.blocos.filter(blocoPronto);
  const [links, musica] = await Promise.all([
    enderecosTemporarios(fotosDe(blocos).flatMap((f) => [f.path, f.mini])),
    enderecoMusica(c.musica?.path)
  ]);
  const abrir = (f: Foto): Foto => ({ ...f, path: links[f.path] ?? '', mini: links[f.mini] ?? '' });
  return {
    paraQuem: c.paraQuem,
    deQuem: c.deQuem,
    titulo: c.titulo,
    aviso: c.aviso,
    fundo: c.fundo,
    musica: c.musica && musica ? { ...c.musica, path: musica } : null,
    carta: c.carta,
    blocos: blocos.map((b) => {
      if (b.tipo === 'foto') return { ...b, foto: abrir(b.foto) };
      if (b.tipo === 'raspadinha') return { ...b, foto: b.foto ? abrir(b.foto) : null };
      return b;
    })
  };
}

// ---------- Senha ----------
export const COOKIE_NOS = 'nos_aberto';

function assinar(texto: string): Buffer {
  const segredo = process.env.ADMIN_PASSWORD;
  if (!segredo) throw new Error('ADMIN_PASSWORD não está configurada.');
  return createHmac('sha256', segredo).update(`cinco-anos:${texto}`).digest();
}

export function senhaConfere(c: CincoAnos, tentativa: string): boolean {
  const certa = normalizarSenha(c.senha);
  if (!certa) return false; // sem senha definida, a página fica fechada
  return timingSafeEqual(assinar(certa), assinar(normalizarSenha(tentativa)));
}

// Trocar a senha (ou o código) derruba quem já tinha entrado.
export function valorCookie(c: CincoAnos): string {
  return assinar(`cookie:${c.codigo}:${normalizarSenha(c.senha)}`).toString('hex');
}

export function cookieConfere(c: CincoAnos, valor: string | undefined): boolean {
  if (!valor || !normalizarSenha(c.senha)) return false;
  const a = Buffer.from(valor);
  const b = Buffer.from(valorCookie(c));
  return a.length === b.length && timingSafeEqual(a, b);
}
