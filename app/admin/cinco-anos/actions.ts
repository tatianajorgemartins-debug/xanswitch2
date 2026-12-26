'use server';

// Painel da página dos 5 anos (/admin/cinco-anos). Tudo confere o login.
import { isAuthenticated } from '@/lib/auth';
import type { CincoAnos } from '@/lib/cincoAnos';
import { autorizarFoto, autorizarMusica, gravarCincoAnos, type Ticket } from '@/lib/cincoAnosDb';

const SEM_LOGIN = 'Seu login do admin venceu. Entre de novo em outra aba e volte aqui.';

export async function salvarCincoAnosAction(
  dados: CincoAnos,
  versaoBase: number
): Promise<{ ok: true; versao: number } | { ok: false; erro: string; travar?: boolean }> {
  if (!(await isAuthenticated())) return { ok: false, erro: SEM_LOGIN };
  try {
    const versao = await gravarCincoAnos(dados, versaoBase);
    if (versao === null) {
      return { ok: false, travar: true, erro: 'A página foi editada em outra aba ou aparelho. Recarregue aqui pra continuar.' };
    }
    return { ok: true, versao };
  } catch (err) {
    console.error('[cinco-anos] salvar:', err);
    return { ok: false, erro: 'Não deu pra salvar agora.' };
  }
}

export async function autorizarFotoAction(
  ext: 'webp' | 'jpg'
): Promise<{ ok: true; grande: Ticket; mini: Ticket } | { ok: false; erro: string }> {
  if (!(await isAuthenticated())) return { ok: false, erro: SEM_LOGIN };
  try {
    return { ok: true, ...(await autorizarFoto(ext === 'jpg' ? 'jpg' : 'webp')) };
  } catch (err) {
    console.error('[cinco-anos] autorizar foto:', err);
    return { ok: false, erro: 'Não deu pra autorizar o envio da foto.' };
  }
}

export async function autorizarMusicaAction(
  ext: 'mp3' | 'm4a'
): Promise<{ ok: true; ticket: Ticket } | { ok: false; erro: string }> {
  if (!(await isAuthenticated())) return { ok: false, erro: SEM_LOGIN };
  try {
    return { ok: true, ticket: await autorizarMusica(ext === 'm4a' ? 'm4a' : 'mp3') };
  } catch (err) {
    console.error('[cinco-anos] autorizar música:', err);
    return { ok: false, erro: 'Não deu pra autorizar o envio da música.' };
  }
}
