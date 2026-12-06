// Botão de destaque do catálogo (admin → Franquia em destaque): além de uma
// franquia, pode mostrar os jogos em promoção. Esse valor especial fica
// guardado no lugar do nome da franquia (site_settings.featured_franchise).
// Arquivo sem dependências: usado no admin, no servidor e no catálogo.
export const FEATURED_PROMO_VALUE = '__promocao__';

// Link direto pros jogos em promoção: /franquia/promocoes.
export const FEATURED_PROMO_SLUG = 'promocoes';

export const FEATURED_PROMO_DEFAULT_LABEL = '🏷️ Jogos em promoção';

export function featuredDefaultLabel(franchise: string): string {
  return franchise === FEATURED_PROMO_VALUE ? FEATURED_PROMO_DEFAULT_LABEL : `🔥 Jogos de ${franchise}`;
}
