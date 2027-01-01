// Busca tudo que o catálogo precisa pra renderizar — jogos, avaliações e o
// ranking de mais desejados. Fica num arquivo à parte (em vez de só dentro
// de app/page.tsx) porque agora tem DUAS páginas que precisam exatamente
// dos mesmos dados: o catálogo normal (app/page.tsx) e o link direto de um
// jogo (app/jogo/[id]/page.tsx, usado pra compartilhar nas redes sociais).
//
// O cache() do React garante que, mesmo chamando essa função várias vezes
// na mesma requisição (o link direto de um jogo chama ela tanto pra montar
// a prévia de compartilhamento — generateMetadata — quanto pra desenhar a
// página em si), o banco só é consultado uma vez.
import { cache } from 'react';
import {
  getActiveGames,
  getApprovedReviews,
  getSiteSetting,
  REVIEWS_BANNER_KEY,
  FEATURED_FRANCHISE_ENABLED_KEY,
  FEATURED_FRANCHISE_KEY,
  FEATURED_FRANCHISE_LABEL_KEY,
  type Game
} from './db';
import { buildWhatsAppContactLink, formatPriceBR } from './whatsapp';
import { gamePrice } from './gamePrice';
import { FEATURED_PROMO_VALUE, featuredDefaultLabel } from './featuredFranchise';
import { getWishlistCounts } from './supabaseAdmin';
import { parsePromoBanner, runningPromoBanner, PROMO_BANNER_KEY, type ActivePromoBanner } from './promoBanner';
import { getNextPromoChange, getPromoEventGames } from './db';
import { jogoOcarinaPublicado } from './ocarinaDb';
import type { ActivePromoStrip } from './promoEvents';
import type { Item, ReviewItem } from '@/app/CatalogClient';

export function toItem(g: Game): Item {
  // Em promoção: o preço promocional vira O preço do jogo em todo o site
  // (card, janela, Pix, pedido, desconto de fidelidade). O preço riscado é
  // sempre o da eShop (o "preço original" do admin), com ou sem promoção;
  // só quando o jogo em promoção não tem preço da eShop cadastrado é que o
  // preço normal do site aparece riscado no lugar, pra promoção não ficar
  // sem referência. O selo "-X%" é calculado sobre o preço riscado, pra
  // bater com o que o cliente vê.
  const { regularPrice, isOnSale, price } = gamePrice(g);
  const eshopPrice = g.original_price ? parseFloat(g.original_price) : null;
  const struckPrice =
    eshopPrice !== null && eshopPrice > price ? eshopPrice : isOnSale ? regularPrice : null;
  return {
    id: g.id,
    name: g.name,
    price,
    priceLabel: formatPriceBR(price),
    originalPriceLabel: struckPrice !== null ? formatPriceBR(struckPrice) : null,
    isOnSale,
    salePercent: isOnSale && struckPrice !== null ? Math.round((1 - price / struckPrice) * 100) : null,
    // Etiqueta do evento de promoção (ex: BLACK FRIDAY) no lugar de "PROMO".
    eventTag: g.promo_event ? { text: g.promo_event.tagText, color: g.promo_event.tagColor } : null,
    imageUrl: g.image_url,
    bannerImageUrl: g.banner_image_url,
    hasBadge: g.has_badge,
    badgeText: g.badge_text,
    badgeColor: g.badge_color,
    franchise: g.franchise,
    platform: g.platform,
    gameType: g.game_type,
    isBestseller: g.is_bestseller,
    isUpcoming: g.is_upcoming,
    description: g.description,
    screenshots: g.screenshots,
    creditPaymentUrl: g.credit_payment_url,
    cardPoints: g.card_points,
    discountEligible: g.discount_eligible
  };
}

// Banner promocional valendo agora, já com os jogos da promoção que o
// clique mostra (ver lib/promoBanner.ts).
async function loadPromoBanner(): Promise<ActivePromoBanner | null> {
  const b = runningPromoBanner(await getSiteSetting(PROMO_BANNER_KEY));
  if (!b) return null;
  const eventGames =
    b.action === 'event' && b.eventId !== null ? await getPromoEventGames(b.eventId).catch(() => null) : null;
  return {
    imageUrl: b.imageUrl,
    mobileImageUrl: b.mobileImageUrl,
    alt: b.alt,
    // Promoção apagada (ou sem jogos): o clique cai pra "jogos em promoção".
    action: b.action === 'event' && !eventGames?.ids.length ? 'sale' : b.action,
    eventGames: eventGames?.ids.length ? eventGames : null
  };
}

// Quando a loja muda sozinha de novo: começo ou fim de uma promoção ou do
// banner (ISO), o que vier antes. Passou dessa hora, a página guardada está
// velha — o navegador percebe e pede a atualização (CatalogClient.tsx).
async function loadProximaMudanca(): Promise<string | null> {
  const agora = Date.now();
  const banner = parsePromoBanner(await getSiteSetting(PROMO_BANNER_KEY));
  const datas = [await getNextPromoChange(), ...(banner?.enabled ? [banner.startsAt, banner.endsAt] : [])]
    .map((d) => (d ? new Date(d).getTime() : NaN))
    .filter((t) => t > agora);
  return datas.length ? new Date(Math.min(...datas)).toISOString() : null;
}

// Faixa do topo: o evento valendo agora com mais jogos em desconto. Sem
// evento valendo, não tem faixa.
function loadPromoStrip(games: Game[]): ActivePromoStrip | null {
  const byEvent = new Map<number, Game[]>();
  for (const g of games) {
    if (!g.promo_event) continue;
    byEvent.set(g.promo_event.id, [...(byEvent.get(g.promo_event.id) ?? []), g]);
  }
  const eventGames = [...byEvent.values()].sort((a, b) => b.length - a.length)[0];
  const event = eventGames?.[0].promo_event;
  if (!event) return null;
  const maxPercent = Math.max(...eventGames.map((g) => toItem(g).salePercent ?? 0));
  return {
    name: event.name,
    tagText: event.tagText,
    color: event.tagColor,
    endsAt: event.endsAt,
    maxPercent: maxPercent > 0 ? maxPercent : null,
    gameIds: eventGames.map((g) => g.id)
  };
}

function byRecentFirst(games: Game[]): Game[] {
  // The Postgres driver hands back updated_at as a Date object, not the
  // string the Game type claims — compare via getTime() so it works
  // whichever shape it actually is.
  return games.slice().sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
}

function toReviewItem(r: Awaited<ReturnType<typeof getApprovedReviews>>[number]): ReviewItem {
  return {
    id: r.id,
    name: r.name,
    instagram: r.instagram,
    rating: r.rating,
    comment: r.comment,
    isFeatured: r.is_featured
  };
}

export type CatalogData = {
  items: Item[];
  featuredItems: Item[];
  bestsellerItems: Item[];
  upcomingItems: Item[];
  mostWantedItems: Item[];
  reviews: ReviewItem[];
  whatsappContactUrl: string | null;
  // Banner fino mostrado no lugar das avaliações na página principal — as
  // avaliações continuam existindo atrás do botão "Ver avaliações" (ver
  // ReviewsModal em CatalogClient.tsx). null enquanto você não subir uma
  // imagem no admin.
  reviewsBannerUrl: string | null;
  // Botão de franquia em destaque, do lado de "Ver avaliações" — null
  // quando desativado no admin. Ver FeaturedFranchisePanel em
  // AdminClient.tsx e o botão em CatalogClient.tsx.
  featuredFranchise: { franchise: string; label: string } | null;
  // Banner promocional que entra no lugar dos "Destaques da semana" — null
  // fora do período marcado no admin (ver lib/promoBanner.ts).
  promoBanner: ActivePromoBanner | null;
  // Faixa no topo do site — null quando nenhum evento está valendo.
  promoStrip: ActivePromoStrip | null;
  // Zelda Tour aberto pro público (admin > Zelda Tour)? Muda o botão do
  // banner da página inicial entre "Jogar agora" e "em breve".
  zeldaTourAberto: boolean;
  // Próximo começo/fim de promoção ou banner (ISO). Ver loadProximaMudanca.
  proximaMudanca: string | null;
};

export const loadCatalogData = cache(async (): Promise<CatalogData> => {
  const games = await getActiveGames();
  const reviews = await getApprovedReviews();
  const reviewsBannerUrl = await getSiteSetting(REVIEWS_BANNER_KEY);

  const featuredFranchiseEnabled = (await getSiteSetting(FEATURED_FRANCHISE_ENABLED_KEY)) === 'true';
  const featuredFranchiseName = await getSiteSetting(FEATURED_FRANCHISE_KEY);
  const featuredFranchiseLabel = await getSiteSetting(FEATURED_FRANCHISE_LABEL_KEY);
  const featuredFranchise =
    featuredFranchiseEnabled && featuredFranchiseName
      ? { franchise: featuredFranchiseName, label: featuredFranchiseLabel || featuredDefaultLabel(featuredFranchiseName) }
      : null;

  const promoBanner = await loadPromoBanner();

  const items = games.map(toItem);
  // Botão "Jogos em promoção" sem nenhum jogo em promoção: some sozinho
  // (volta quando algum jogo entrar em promoção).
  const featuredFranchiseShown =
    featuredFranchise?.franchise === FEATURED_PROMO_VALUE && !items.some((it) => it.isOnSale) ? null : featuredFranchise;
  const featuredItems = byRecentFirst(games.filter((g) => g.is_featured)).map(toItem);
  const bestsellerItems = byRecentFirst(games.filter((g) => g.is_bestseller)).map(toItem);
  const upcomingItems = byRecentFirst(games.filter((g) => g.is_upcoming)).map(toItem);

  // Se o banco da lista de desejos ainda não estiver configurado (por
  // exemplo, a migração db/migration-wishlist.sql ainda não foi rodada),
  // não deixa isso quebrar o catálogo inteiro — só mostra sem essa vitrine.
  const wishlistCounts = await getWishlistCounts().catch(() => new Map<number, number>());
  const mostWantedItems = items
    .map((item) => ({ item, count: wishlistCounts.get(item.id) ?? 0 }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count)
    // Mesma quantidade que a vitrine mostra (CatalogClient.tsx) — senão o
    // último card só aparecia depois, quando a contagem atualizada chegava.
    .slice(0, 5)
    .map((entry) => entry.item);

  return {
    items,
    featuredItems,
    bestsellerItems,
    upcomingItems,
    mostWantedItems,
    reviews: reviews.map(toReviewItem),
    whatsappContactUrl: buildWhatsAppContactLink(),
    reviewsBannerUrl,
    featuredFranchise: featuredFranchiseShown,
    promoBanner,
    promoStrip: loadPromoStrip(games),
    proximaMudanca: await loadProximaMudanca(),
    // fora do site oficial (computador de teste) o jogo sempre abre
    zeldaTourAberto: process.env.VERCEL_ENV !== 'production' || (await jogoOcarinaPublicado().catch(() => false))
  };
});
