'use server';

import { cookies } from 'next/headers';
import type { DadosPagina } from '@/lib/cincoAnos';
import { COOKIE_NOS, lerCincoAnos, montarPagina, senhaConfere, valorCookie } from '@/lib/cincoAnosDb';

export async function abrirAction(
  codigo: string,
  senha: string
): Promise<{ ok: true; dados: DadosPagina } | { ok: false; erro: string }> {
  // Meio segundo por tentativa: ninguém percebe, mas atrapalha chute em série.
  await new Promise((r) => setTimeout(r, 500));
  try {
    const c = await lerCincoAnos();
    if (!c || typeof codigo !== 'string' || c.codigo !== codigo) return { ok: false, erro: 'Esse link não vale mais.' };
    if (typeof senha !== 'string' || senha.length > 100 || !senhaConfere(c, senha)) {
      return { ok: false, erro: 'Não é essa… tenta de novo, você sabe!' };
    }
    const dados = await montarPagina(c);
    (await cookies()).set(COOKIE_NOS, valorCookie(c), {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/nos',
      maxAge: 60 * 60 * 24 * 365
    });
    return { ok: true, dados };
  } catch (err) {
    console.error('[cinco-anos] abrir:', err);
    return { ok: false, erro: 'A conexão falhou. Tenta de novo?' };
  }
}
