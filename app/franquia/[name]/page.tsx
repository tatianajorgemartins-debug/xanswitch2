import type { Metadata } from 'next';
import { ViewTransition } from 'react';
import SiteShell from '@/app/SiteShell';
import { notFound } from 'next/navigation';
import { loadCatalogData } from '@/lib/catalogData';
import CatalogClient from '@/app/CatalogClient';
import { FEATURED_PROMO_SLUG, FEATURED_PROMO_VALUE } from '@/lib/featuredFranchise';

// Link direto pra uma franquia específica (ex: /franquia/Legend%20Of%20Zelda)
// — é o que o botão de "franquia em destaque" usa pra ser compartilhável
// (ver FeaturedFranchisePanel em app/admin/AdminClient.tsx). Mesma ideia do
// link direto de um jogo (app/jogo/[id]/page.tsx): mostra o catálogo
// inteiro, só que já filtrado pra essa franquia ao carregar.
//
// Se a franquia do link não bater com nenhum jogo ativo, cai na página de
// "não encontrado" em vez de mostrar um catálogo vazio sem explicação.

// decodeURIComponent defensivo: em alguns casos (observado no modo dev) o
// valor já vem decodificado pelo Next, em outros ainda vem cru
// (ex: "Legend%20Of%20Zelda") — decodificar de novo um texto que já não
// tem nenhum "%XX" é inofensivo, então isso cobre os dois casos sem
// depender de qual exatamente o Next entrega em cada chamada.
function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

// Guardada pronta por até 24 h (o admin atualiza na hora ao salvar). Sem
// isto, cada visita — inclusive de robô — consultava o banco e o mantinha
// ligado (o Neon cobra por hora ligado). A lista vazia = cada página é
// gerada na primeira visita e depois reaproveitada.
export const revalidate = 86400;
export function generateStaticParams() {
  return [];
}

async function findFranchise(name: string) {
  const data = await loadCatalogData();
  const decoded = safeDecode(name);
  // /franquia/promocoes: os jogos em promoção (botão de destaque do admin).
  if (decoded === FEATURED_PROMO_SLUG) {
    return { data, exists: true, decoded, promo: true };
  }
  const exists = data.items.some((item) => item.franchise === decoded);
  return { data, exists, decoded, promo: false };
}

export async function generateMetadata({ params }: { params: Promise<{ name: string }> }): Promise<Metadata> {
  const { name } = await params;
  const { exists, decoded, promo } = await findFranchise(name);
  if (!exists) return {};

  const title = promo ? 'Jogos em promoção — XAN Switch' : `Jogos de ${decoded} — XAN Switch`;
  const description = promo
    ? 'Confira os jogos em promoção na XAN Switch — código digital, entrega rápida.'
    : `Confira todos os jogos de ${decoded} disponíveis na XAN Switch — código digital, entrega rápida.`;

  // Imagem de prévia: a mesma do site (app/opengraph-image.jpg).
  return { title, description, openGraph: { title, description, images: ['/opengraph-image.jpg'] } };
}

export default async function FranchisePage({ params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const { data, exists, decoded, promo } = await findFranchise(name);
  if (!exists) notFound();

  // Ver o comentário em app/page.tsx sobre o <ViewTransition>.
  return (
    <SiteShell>
      <ViewTransition>
        <CatalogClient {...data} initialFranchiseFilter={promo ? FEATURED_PROMO_VALUE : decoded} />
      </ViewTransition>
    </SiteShell>
  );
}
