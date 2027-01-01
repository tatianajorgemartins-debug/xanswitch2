// Estado público do sorteio ao vivo (/sorteio/<slug> pergunta isso a cada
// ~2 s). Sem dados privados. O cache de 1 s na Vercel junta os pedidos de
// quem está assistindo, pra a live não sobrecarregar o banco.
import { isAuthenticated } from '@/lib/auth';
import { montarEstadoPublico, obterSorteioPorSlug, sorteioVisivel } from '@/lib/sorteioDb';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  try {
    const sorteio = await obterSorteioPorSlug(slug);
    if (!sorteio) return Response.json({ erro: 'não encontrado' }, { status: 404 });
    if (!sorteioVisivel(sorteio)) {
      // Rascunho: só o admin logado vê (prévia), e sem cache compartilhado.
      if (!(await isAuthenticated())) return Response.json({ erro: 'não encontrado' }, { status: 404 });
      return Response.json(await montarEstadoPublico(sorteio), { headers: { 'Cache-Control': 'private, no-store' } });
    }
    return Response.json(await montarEstadoPublico(sorteio), {
      // Encerrado não muda mais: 1 hora guardado, pra aba esquecida aberta
      // não manter o banco ligado.
      headers: {
        'Cache-Control':
          sorteio.status === 'finalizado' ? 'public, s-maxage=3600' : 'public, s-maxage=1, stale-while-revalidate=1'
      }
    });
  } catch (err) {
    console.error('[sorteio] estado:', err);
    return Response.json({ erro: 'indisponível' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
