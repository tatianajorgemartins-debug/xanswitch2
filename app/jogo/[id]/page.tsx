import type { Metadata } from 'next';
import { ViewTransition } from 'react';
import SiteShell from '@/app/SiteShell';
import { notFound } from 'next/navigation';
import { loadCatalogData } from '@/lib/catalogData';
import CatalogClient from '@/app/CatalogClient';

// Essa página existe só pra ter um link "direto" de cada jogo, pra você
// compartilhar nas redes sociais (ver o botão "Compartilhar" dentro do
// modal de compra). Ela mostra o catálogo inteiro, igual à página
// principal — só que já abre o modal do jogo em questão sozinha, e monta
// uma prévia (título, descrição, capa) que aparece quando o link é colado
// no WhatsApp, Instagram etc.
//
// Se o link apontar pra um jogo que não existe mais (foi excluído ou
// arquivado), cai na página de "não encontrado" do Next em vez de quebrar.

// Guardada pronta por até 24 h (o admin atualiza na hora ao salvar). Sem
// isto, cada visita — inclusive de robô — consultava o banco e o mantinha
// ligado (o Neon cobra por hora ligado). A lista vazia = cada página é
// gerada na primeira visita e depois reaproveitada.
export const revalidate = 86400;
export function generateStaticParams() {
  return [];
}

async function findGame(id: string) {
  const data = await loadCatalogData();
  const gameId = Number(id);
  return { data, game: data.items.find((item) => item.id === gameId) ?? null };
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const { game } = await findGame(id);
  if (!game) return {};

  const title = `${game.name} — XAN Switch`;
  const description = game.description?.trim()
    ? game.description.slice(0, 200)
    : `Compre ${game.name} com Pix, direto pelo site — código digital, entrega rápida.`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      images: game.imageUrl ? [game.imageUrl] : undefined
    }
  };
}

export default async function GamePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { data, game } = await findGame(id);
  if (!game) notFound();

  // Ver o comentário em app/page.tsx sobre o <ViewTransition> — mesma
  // transição ao trocar de catálogo a partir do link direto de um jogo.
  return (
    <SiteShell>
      <ViewTransition>
        <CatalogClient {...data} initialGameId={game.id} />
      </ViewTransition>
    </SiteShell>
  );
}
