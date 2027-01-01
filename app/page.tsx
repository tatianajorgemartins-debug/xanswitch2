import { ViewTransition } from 'react';
import SiteShell from './SiteShell';
import { loadCatalogData } from '@/lib/catalogData';
import CatalogClient from './CatalogClient';

// Antes esta página era "force-dynamic" (nunca cacheada — cada visita
// refazia a consulta ao banco do zero, o que ajudou a estourar o limite de
// banda do Vercel Blob). Agora ela é cacheada como página (ISR): fica
// pronta por até 1 hora antes de ser gerada de novo sozinha — as ações do
// admin (app/admin/actions.ts) também pedem pra regenerar na hora via
// revalidatePath('/', 'layout'), e o começo/fim de promoção agendada é
// conferido pelo navegador (proximaMudanca em CatalogClient.tsx).
// NÃO baixar pra poucos minutos: o Neon cobra por hora ligado e só desliga
// depois de 5 minutos sem consulta — com 300 aqui ele nunca dormia.
export const revalidate = 3600;

export default async function CatalogPage() {
  const data = await loadCatalogData();
  // <ViewTransition> sem nome participa da transição "padrão" (crossfade)
  // da View Transitions API — é o que anima a troca pro catálogo de
  // produtos físicos (e vice-versa) pelo seletor no cabeçalho (ver
  // SiteHeader.tsx, que usa <Link> em vez de <a> exatamente pra isso
  // funcionar) em vez de trocar tudo instantaneamente. Duração controlada
  // em app/globals.css. Sem suporte do navegador, a navegação continua
  // funcionando normal, só sem a animação.
  return (
    <SiteShell>
      <ViewTransition>
        <CatalogClient {...data} />
      </ViewTransition>
    </SiteShell>
  );
}
