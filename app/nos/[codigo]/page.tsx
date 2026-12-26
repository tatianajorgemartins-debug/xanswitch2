import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { isAuthenticated } from '@/lib/auth';
import { COOKIE_NOS, cookieConfere, lerCincoAnos, montarPagina } from '@/lib/cincoAnosDb';
import { abrirAction } from '../actions';
import { FONTES } from '../fontes';
import Historia from '../Historia';
import '../nos.css';

// Página-presente dos 5 anos. Não tem link nenhum pra ela na loja, fica fora
// do Google, e o conteúdo só sai do servidor depois da senha. Tudo é editado
// em /admin/cinco-anos.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Tem uma coisa pra você',
  description: 'Abre com calma.',
  robots: { index: false, follow: false, nocache: true },
  referrer: 'no-referrer',
  openGraph: { title: 'Tem uma coisa pra você', description: 'Abre com calma.', siteName: ' ', type: 'website' }
};

export const viewport: Viewport = { themeColor: '#1e0b36' };

export default async function NosPage({
  params,
  searchParams
}: {
  params: Promise<{ codigo: string }>;
  searchParams: Promise<{ como?: string }>;
}) {
  const { codigo } = await params;
  const c = await lerCincoAnos();
  if (!c || c.codigo !== codigo) notFound();

  // O admin entra direto; com ?como=ela vê a porta igual ela vai ver.
  const comoEla = (await searchParams).como === 'ela';
  const liberado =
    !comoEla && ((await isAuthenticated()) || cookieConfere(c, (await cookies()).get(COOKIE_NOS)?.value));

  return (
    <div className={`nos ${FONTES}`}>
      <Historia
        codigo={c.codigo}
        paraQuem={c.paraQuem}
        dica={c.dica}
        inicial={liberado ? await montarPagina(c) : null}
        abrir={abrirAction}
      />
    </div>
  );
}
