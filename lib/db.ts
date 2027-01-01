// A conexão em si mora em lib/sql.ts, compartilhada com
// lib/physicalProducts.ts (catálogo de produtos físicos) — mesmo banco,
// tabelas completamente separadas. Ver o comentário lá pra entender por quê.
import { getSql } from './sql';
import { gamePrice } from './gamePrice';
import { priceWithEvent, type DiscountType, type GamePromoEvent, type PromoEventRow } from './promoEvents';

export type Platform = 'switch1' | 'switch2' | 'both';
export type GameType = 'base' | 'dlc' | 'update';

export type Game = {
  id: number;
  name: string;
  price: string; // numeric comes back as string from postgres
  original_price: string | null;
  image_url: string | null;
  // Imagem separada só pros banners largos (Destaque da semana / Mais
  // aguardados) — se estiver vazia, esses banners caem de volta pra
  // image_url (a capa quadrada normal), esticada/cortada pra caber.
  banner_image_url: string | null;
  has_badge: boolean;
  badge_text: string;
  badge_color: string;
  franchise: string | null;
  platform: Platform;
  game_type: GameType;
  is_featured: boolean;
  is_bestseller: boolean;
  is_upcoming: boolean;
  archived: boolean;
  description: string | null;
  screenshots: string[]; // guardado como JSONB — o driver já devolve como array pronto
  // Link de pagamento parcelado (crédito) configurado manualmente no admin,
  // pra jogos onde você quer oferecer essa opção além do Pix à vista —
  // ver StepSummary em app/PurchaseModal.tsx.
  credit_payment_url: string | null;
  // Quantos pontos o card colecionável desse jogo vale (1 a 5) — ver
  // CollectibleCard.tsx e a seção de gamificação do README.
  card_points: number;
  // Se marcado, o cliente pode usar um desconto de fidelidade (trocado por
  // pontos) na compra desse jogo — ver a seção "Troca de pontos por
  // desconto" do README.
  discount_eligible: boolean;
  // Link do jogo na Amazon Japão (onde a loja compra o código). Só vai no
  // aviso de venda do Telegram e no admin — nunca pro catálogo público
  // (ver toItem em lib/catalogData.ts).
  amazon_jp_url: string | null;
  // Preço promocional: quando menor que price, o jogo está em promoção e
  // esse é o valor cobrado (ver toItem em lib/catalogData.ts). Vem do
  // driver como string, igual a price.
  promo_price: string | null;
  // Preço automático pela Amazon JP (ver lib/autoPricing.ts): false = o
  // sistema diário não mexe no preço. amazon_* = o que a última consulta leu.
  auto_price: boolean;
  amazon_yen: number | null;
  amazon_checked_at: Date | null;
  amazon_error: string | null;
  // Evento de promoção valendo agora pra esse jogo (Black Friday etc.) —
  // não é coluna da tabela: preenchido por attachPromoEvents. Ver
  // lib/promoEvents.ts.
  promo_event?: GamePromoEvent | null;
  created_at: Date; // timestamptz comes back as a real Date, not a string
  updated_at: Date;
};

// Esta é a consulta que roda no catálogo PÚBLICO (a página que os clientes
// veem). Antigamente ela era embrulhada com unstable_cache (o cache "por
// dentro" da função) — mas na prática, nesta versão do Next.js rodando na
// Vercel, a invalidação desse cache (via revalidateTag) não estava
// respondendo de forma confiável: uma alteração no admin podia não
// aparecer pro público nem depois de vários minutos, mesmo chamando
// revalidateTag corretamente. Então essa função voltou a ser simples (sem
// cache próprio) — quem cuida de não bater no banco a cada visita agora é
// só o cache da PÁGINA em si (o "export const revalidate" em
// app/page.tsx), que testamos e confirmamos que responde direito a
// revalidatePath('/') nas ações do admin.
export async function getActiveGames(): Promise<Game[]> {
  const rows = await getSql()`
    SELECT * FROM games WHERE archived = FALSE ORDER BY sort_name ASC
  `;
  return attachPromoEvents(rows as Game[]);
}

export async function getAllGames(): Promise<Game[]> {
  const rows = await getSql()`
    SELECT * FROM games ORDER BY archived ASC, sort_name ASC
  `;
  return attachPromoEvents(rows as Game[]);
}

export async function getGameById(id: number): Promise<Game | null> {
  const rows = await getSql()`SELECT * FROM games WHERE id = ${id}`;
  const game = (rows[0] as Game) ?? null;
  return game ? (await attachPromoEvents([game]))[0] : null;
}

// ---------- Eventos de promoção (lib/promoEvents.ts) ----------

export async function getAllPromoEvents(): Promise<PromoEventRow[]> {
  const rows = await getSql()`
    SELECT e.*, COALESCE(array_agg(g.game_id) FILTER (WHERE g.game_id IS NOT NULL), '{}') AS game_ids
    FROM promo_events e
    LEFT JOIN promo_event_games g ON g.event_id = e.id
    GROUP BY e.id
    ORDER BY e.starts_at DESC
  `;
  return rows as PromoEventRow[];
}

// Etiqueta e jogos de uma promoção (mesmo antes de começar) — usado pelo
// clique do banner promocional (lib/promoBanner.ts). null se não existir.
export async function getPromoEventGames(eventId: number): Promise<{ label: string; ids: number[] } | null> {
  const rows = await getSql()`
    SELECT e.tag_text, COALESCE(array_agg(g.game_id) FILTER (WHERE g.game_id IS NOT NULL), '{}') AS game_ids
    FROM promo_events e
    LEFT JOIN promo_event_games g ON g.event_id = e.id
    WHERE e.id = ${eventId}
    GROUP BY e.id
  `;
  const row = rows[0] as { tag_text: string; game_ids: number[] } | undefined;
  return row ? { label: row.tag_text, ids: row.game_ids.map(Number) } : null;
}

// Só "tabela não existe" (42P01) vira vazio. Outra falha sobe: a página
// guardada anterior continua no ar, em vez de guardar uma sem a promoção.
export function semTabela<T>(err: unknown, vazio: T): T {
  if ((err as { code?: string })?.code === '42P01') return vazio;
  throw err;
}

// Próximo começo ou fim de promoção (ISO), pra página guardada em cache
// saber quando ficou velha. null = nada agendado (ou tabela ainda não criada).
export async function getNextPromoChange(): Promise<string | null> {
  const rows = await getSql()`
    SELECT min(t) AS t FROM (
      SELECT starts_at AS t FROM promo_events WHERE enabled
      UNION ALL SELECT ends_at FROM promo_events WHERE enabled
    ) x WHERE t > now()
  `.catch((err) => semTabela(err, [] as Record<string, unknown>[]));
  const t = rows[0]?.t as Date | string | null | undefined;
  return t ? new Date(t).toISOString() : null;
}

async function getRunningPromoEvents(): Promise<PromoEventRow[]> {
  const rows = await getSql()`
    SELECT e.*, COALESCE(array_agg(g.game_id) FILTER (WHERE g.game_id IS NOT NULL), '{}') AS game_ids
    FROM promo_events e
    JOIN promo_event_games g ON g.event_id = e.id
    WHERE e.enabled AND e.starts_at <= now() AND (e.ends_at IS NULL OR e.ends_at > now())
    GROUP BY e.id
  `;
  return rows as PromoEventRow[];
}

// Pendura em cada jogo o evento que está valendo agora (se um jogo estiver
// em mais de um, vale o que deixa mais barato). O desconto é aplicado em
// cima do preço que já valeria (o promocional, se houver). Antes de rodar
// db/migration-eventos-promocao.sql a consulta falha — aí fica tudo como
// antes, sem evento.
async function attachPromoEvents(games: Game[]): Promise<Game[]> {
  const events = await getRunningPromoEvents().catch((err) => semTabela(err, [] as PromoEventRow[]));
  if (events.length === 0) return games;
  return games.map((g) => {
    const base = gamePrice({ ...g, promo_event: null }).price;
    let best: GamePromoEvent | null = null;
    for (const e of events) {
      if (!e.game_ids.includes(g.id)) continue;
      const price = priceWithEvent(base, e.discount_type, parseFloat(e.discount_value));
      if (price < base && (!best || price < best.price)) {
        best = {
          id: e.id,
          name: e.name,
          tagText: e.tag_text,
          tagColor: e.tag_color,
          endsAt: e.ends_at ? new Date(e.ends_at).toISOString() : null,
          price
        };
      }
    }
    return best ? { ...g, promo_event: best } : g;
  });
}

export type PromoEventFields = {
  name: string;
  tag_text: string;
  tag_color: string;
  discount_type: DiscountType;
  discount_value: number;
  starts_at: string; // ISO
  ends_at: string | null;
  enabled: boolean;
  game_ids: number[];
};

export async function savePromoEvent(id: number | null, f: PromoEventFields): Promise<number> {
  const sql = getSql();
  let eventId = id;
  if (eventId === null) {
    const rows = await sql`
      INSERT INTO promo_events (name, tag_text, tag_color, discount_type, discount_value, starts_at, ends_at, enabled)
      VALUES (${f.name}, ${f.tag_text}, ${f.tag_color}, ${f.discount_type}, ${f.discount_value}, ${f.starts_at}, ${f.ends_at}, ${f.enabled})
      RETURNING id
    `;
    eventId = (rows[0] as { id: number }).id;
  } else {
    await sql`
      UPDATE promo_events SET
        name = ${f.name}, tag_text = ${f.tag_text}, tag_color = ${f.tag_color},
        discount_type = ${f.discount_type}, discount_value = ${f.discount_value},
        starts_at = ${f.starts_at}, ends_at = ${f.ends_at}, enabled = ${f.enabled}
      WHERE id = ${eventId}
    `;
  }
  await sql`DELETE FROM promo_event_games WHERE event_id = ${eventId}`;
  if (f.game_ids.length > 0) {
    await sql`
      INSERT INTO promo_event_games (event_id, game_id)
      SELECT ${eventId}, unnest(${f.game_ids}::int[])
      ON CONFLICT DO NOTHING
    `;
  }
  return eventId;
}

export async function setPromoEventEnabled(id: number, enabled: boolean): Promise<void> {
  await getSql()`UPDATE promo_events SET enabled = ${enabled} WHERE id = ${id}`;
}

export async function deletePromoEvent(id: number): Promise<void> {
  await getSql()`DELETE FROM promo_events WHERE id = ${id}`;
}

export async function createGame(data: {
  name: string;
  price: number;
  original_price: number | null;
  image_url: string | null;
  banner_image_url: string | null;
  has_badge: boolean;
  badge_text: string;
  badge_color: string;
  franchise: string | null;
  platform: Platform;
  game_type: GameType;
  is_featured: boolean;
  is_bestseller: boolean;
  is_upcoming: boolean;
  description: string | null;
  screenshots: string[];
  credit_payment_url: string | null;
  card_points: number;
  discount_eligible: boolean;
  amazon_jp_url: string | null;
  promo_price: number | null;
  auto_price: boolean;
}): Promise<Game> {
  const rows = await getSql()`
    INSERT INTO games (name, price, original_price, image_url, banner_image_url, has_badge, badge_text, badge_color, franchise, platform, game_type, is_featured, is_bestseller, is_upcoming, description, screenshots, credit_payment_url, card_points, discount_eligible, amazon_jp_url, promo_price, auto_price)
    VALUES (${data.name}, ${data.price}, ${data.original_price}, ${data.image_url}, ${data.banner_image_url}, ${data.has_badge}, ${data.badge_text}, ${data.badge_color}, ${data.franchise}, ${data.platform}, ${data.game_type}, ${data.is_featured}, ${data.is_bestseller}, ${data.is_upcoming}, ${data.description}, ${JSON.stringify(data.screenshots)}::jsonb, ${data.credit_payment_url}, ${data.card_points}, ${data.discount_eligible}, ${data.amazon_jp_url}, ${data.promo_price}, ${data.auto_price})
    RETURNING *
  `;
  return rows[0] as Game;
}

export async function updateGame(
  id: number,
  data: {
    name: string;
    price: number;
    original_price: number | null;
    image_url: string | null;
    banner_image_url: string | null;
    has_badge: boolean;
    badge_text: string;
    badge_color: string;
    franchise: string | null;
    platform: Platform;
    game_type: GameType;
    is_featured: boolean;
    is_bestseller: boolean;
    is_upcoming: boolean;
    description: string | null;
    screenshots: string[];
    credit_payment_url: string | null;
    card_points: number;
    discount_eligible: boolean;
    amazon_jp_url: string | null;
    promo_price: number | null;
    auto_price: boolean;
  }
): Promise<Game> {
  const rows = await getSql()`
    UPDATE games SET
      name = ${data.name},
      price = ${data.price},
      original_price = ${data.original_price},
      image_url = ${data.image_url},
      banner_image_url = ${data.banner_image_url},
      has_badge = ${data.has_badge},
      badge_text = ${data.badge_text},
      badge_color = ${data.badge_color},
      franchise = ${data.franchise},
      platform = ${data.platform},
      game_type = ${data.game_type},
      is_featured = ${data.is_featured},
      is_bestseller = ${data.is_bestseller},
      is_upcoming = ${data.is_upcoming},
      description = ${data.description},
      screenshots = ${JSON.stringify(data.screenshots)}::jsonb,
      credit_payment_url = ${data.credit_payment_url},
      card_points = ${data.card_points},
      discount_eligible = ${data.discount_eligible},
      amazon_jp_url = ${data.amazon_jp_url},
      promo_price = ${data.promo_price},
      auto_price = ${data.auto_price},
      updated_at = now()
    WHERE id = ${id}
    RETURNING *
  `;
  return rows[0] as Game;
}

export async function setArchived(id: number, archived: boolean): Promise<void> {
  await getSql()`UPDATE games SET archived = ${archived}, updated_at = now() WHERE id = ${id}`;
}

export async function deleteGame(id: number): Promise<void> {
  await getSql()`DELETE FROM games WHERE id = ${id}`;
}

// Total já somado. As visitas de hoje ficam no Supabase até a rotina diária
// (lib/visitas.ts) trazer pra cá.
export async function getVisitCount(): Promise<number> {
  const rows = await getSql()`SELECT value FROM site_settings WHERE key = 'visit_count'`;
  return rows[0]?.value ? parseInt(rows[0].value as string, 10) : 0;
}

// Soma várias visitas de uma vez (rotina diária, lib/visitas.ts) — nunca a
// cada visita: isso mantinha o Neon ligado o dia todo.
export async function addVisits(n: number): Promise<void> {
  await getSql()`
    INSERT INTO site_settings (key, value) VALUES ('visit_count', ${String(n)})
    ON CONFLICT (key) DO UPDATE SET value = (COALESCE(site_settings.value, '0')::int + ${n}::int)::text
  `;
}

// Acesso genérico à tabela site_settings (chave/valor) — usado hoje pelo
// banner que substitui as avaliações na página principal (ver
// REVIEWS_BANNER_KEY em app/admin/actions.ts), mas serve pra qualquer
// configuração futura de "um valor só pro site inteiro", sem precisar de
// uma coluna nova pra cada uma.
export async function getSiteSetting(key: string): Promise<string | null> {
  const rows = await getSql()`SELECT value FROM site_settings WHERE key = ${key}`;
  return (rows[0]?.value as string | undefined) ?? null;
}

// Chave usada em site_settings pra guardar a URL do banner fino que
// substitui as avaliações na página principal (ver updateReviewsBannerAction
// em app/admin/actions.ts e como app/page.tsx / CatalogClient.tsx usam ela).
export const REVIEWS_BANNER_KEY = 'reviews_banner_image_url';

// Chave usada em site_settings pra guardar quantos reais valem os 5 pontos
// trocados por desconto (ver updateLoyaltyDiscountAmountAction em
// app/admin/actions.ts e getDiscountAmount em app/cardActions.ts). Mudar
// esse valor também atualiza, na hora, todo crédito AINDA disponível (ver
// updateAvailableDiscountCreditsAmount mais abaixo) — assim o que aparece
// na página do jogo nunca fica "fora de sincronia" com o valor configurado
// aqui. Créditos já usados mantêm o valor histórico de quando foram
// gastos, sem alteração.
export const LOYALTY_DISCOUNT_AMOUNT_KEY = 'loyalty_discount_amount';

// Chaves usadas em site_settings pro botão de "franquia em destaque" que
// aparece do lado do botão "Ver avaliações" no catálogo — pra divulgar uma
// promoção específica (ex: "Jogos de Zelda em destaque"). Ver
// updateFeaturedFranchiseAction em app/admin/actions.ts e como
// CatalogClient.tsx usa esses valores. featuredFranchiseEnabled controla só
// se o botão aparece — o nome da franquia e o texto do botão ficam
// guardados mesmo quando desativado, pra não precisar digitar de novo da
// próxima vez.
export const FEATURED_FRANCHISE_ENABLED_KEY = 'featured_franchise_enabled';
export const FEATURED_FRANCHISE_KEY = 'featured_franchise';
export const FEATURED_FRANCHISE_LABEL_KEY = 'featured_franchise_label';

export async function setSiteSetting(key: string, value: string | null): Promise<void> {
  await getSql()`
    INSERT INTO site_settings (key, value) VALUES (${key}, ${value})
    ON CONFLICT (key) DO UPDATE SET value = ${value}
  `;
}

export type Review = {
  id: number;
  name: string;
  instagram: string | null;
  rating: number;
  comment: string;
  approved: boolean;
  is_featured: boolean;
  created_at: Date;
};

// Mesma lógica de getActiveGames acima — esta é a consulta usada no
// catálogo público, sem cache próprio (só o cache da página cuida disso).
export async function getApprovedReviews(): Promise<Review[]> {
  const rows = await getSql()`
    SELECT * FROM reviews WHERE approved = TRUE ORDER BY is_featured DESC, created_at DESC
  `;
  return rows as Review[];
}

export async function getAllReviews(): Promise<Review[]> {
  const rows = await getSql()`SELECT * FROM reviews ORDER BY approved ASC, created_at DESC`;
  return rows as Review[];
}

export async function createReview(data: {
  name: string;
  instagram: string | null;
  rating: number;
  comment: string;
}): Promise<Review> {
  const rows = await getSql()`
    INSERT INTO reviews (name, instagram, rating, comment)
    VALUES (${data.name}, ${data.instagram}, ${data.rating}, ${data.comment})
    RETURNING *
  `;
  return rows[0] as Review;
}

export async function setReviewApproved(id: number, approved: boolean): Promise<void> {
  await getSql()`UPDATE reviews SET approved = ${approved} WHERE id = ${id}`;
}

export async function setReviewFeatured(id: number, featured: boolean): Promise<void> {
  await getSql()`UPDATE reviews SET is_featured = ${featured} WHERE id = ${id}`;
}

export async function deleteReview(id: number): Promise<void> {
  await getSql()`DELETE FROM reviews WHERE id = ${id}`;
}

// Pedidos: um registro é criado quando o cliente clica em "Já paguei —
// confirmar pedido" no fluxo Pix, ou em "Continuar pro pagamento" no fluxo
// de crédito parcelado (ver confirmOrderAction e confirmCreditOrderAction
// em app/orderActions.ts). Como não existe gateway de pagamento, isso é
// uma declaração/intenção do próprio cliente — não uma confirmação
// automática de que o dinheiro realmente caiu na conta. status guarda em
// que pé está o atendimento (por padrão 'aguardando_codigo': pagamento
// declarado, código ainda não enviado). payment_method só diferencia os
// dois caminhos pra fins de exibição no admin — os dois pedem e-mail e os
// dois premiam o card colecionável.
export type Order = {
  id: number;
  game_id: number | null;
  game_name: string;
  price: string; // numeric comes back as string from postgres
  customer_email: string | null;
  status: string;
  // Resposta opcional de "como você conheceu a loja?", marcada na tela de
  // pagamento — null quando o cliente não respondeu.
  referral_source: string | null;
  payment_method: string;
  // Card colecionável ganho nesse pedido (Pix ou crédito parcelado — ver
  // confirmOrderAction e confirmCreditOrderAction). card_points_earned e
  // card_image_url são uma "foto" dos dados do jogo no momento da compra,
  // pra o card não mudar se você editar o jogo depois. card_points_confirmed
  // começa falso e só vira true quando você confirma manualmente em
  // "🎖️ Clientes" — porque não existe gateway de pagamento pra confirmar
  // sozinho que o dinheiro realmente caiu na conta.
  card_points_earned: number;
  card_image_url: string | null;
  card_points_confirmed: boolean;
  // Quanto de desconto (R$) foi usado nesse pedido, trocado por pontos —
  // ver a seção "Troca de pontos por desconto" do README. Zero quando
  // nenhum desconto foi aplicado.
  discount_applied: string; // numeric comes back as string from postgres
  // Id do pagamento no Mercado Pago quando o Pix foi automático (ver
  // lib/mercadoPagoOrders.ts) — null nos pedidos do Pix de sempre.
  mp_payment_id: string | null;
  // Chave do jogo enviada pro cliente pelo admin e quando o e-mail saiu
  // (ver db/migration-entrega-codigo.sql e sendGameCodeAction em
  // app/admin/actions.ts). Null/undefined enquanto não foi enviada — e
  // também antes de rodar a migração.
  delivered_code?: string | null;
  code_sent_at?: Date | null;
  // 'email' ou 'whatsapp' — por onde a chave foi enviada.
  code_sent_via?: string | null;
  // WhatsApp que o cliente informou na compra (opcional — só números, com
  // 55 na frente). Preenchido = a chave vai pelo WhatsApp; vazio = por
  // e-mail. Ver lib/deliveryWhatsApp.ts.
  customer_whatsapp?: string | null;
  // Controle de vendas (db/migration-controle-vendas.sql — undefined antes
  // dela): custo da chave e taxa extra em R$ (numeric vem como string),
  // observação, nome/@ do cliente, origem ('site' ou 'manual') e quando foi
  // concluída. Ver lib/sales.ts.
  cost?: string | null;
  fee?: string | null;
  notes?: string | null;
  customer_name?: string | null;
  source?: string;
  completed_at?: Date | null;
  created_at: Date;
};

export async function createOrder(data: {
  game_id: number | null;
  game_name: string;
  price: number;
  customer_email: string | null;
  referral_source: string | null;
  payment_method: string;
  card_points_earned: number;
  card_image_url: string | null;
  discount_applied: number;
}): Promise<Order> {
  const rows = await getSql()`
    INSERT INTO orders (game_id, game_name, price, customer_email, referral_source, payment_method, card_points_earned, card_image_url, discount_applied)
    VALUES (${data.game_id}, ${data.game_name}, ${data.price}, ${data.customer_email}, ${data.referral_source}, ${data.payment_method}, ${data.card_points_earned}, ${data.card_image_url}, ${data.discount_applied})
    RETURNING *
  `;
  return rows[0] as Order;
}

// Pedido pago pelo Mercado Pago (ver lib/mercadoPagoOrders.ts): o
// pagamento já foi confirmado pelo próprio Mercado Pago, então os pontos
// do card entram confirmados direto, sem esperar você em "🎖️ Clientes".
// payment_method: 'pix', 'cartao' (cartão pelo Mercado Pago — diferente
// de 'credito', o link de pagamento externo configurado por jogo) ou
// 'pix+cartao' (parte no Pix, parte no cartão).
export async function createPaidMercadoPagoOrder(data: {
  game_id: number | null;
  game_name: string;
  price: number;
  customer_email: string;
  referral_source: string | null;
  payment_method: MpPaymentMethod;
  card_points_earned: number;
  card_image_url: string | null;
  discount_applied: number;
  mp_payment_id: string;
}): Promise<Order> {
  const rows = await getSql()`
    INSERT INTO orders (game_id, game_name, price, customer_email, referral_source, payment_method, card_points_earned, card_image_url, discount_applied, card_points_confirmed, mp_payment_id)
    VALUES (${data.game_id}, ${data.game_name}, ${data.price}, ${data.customer_email}, ${data.referral_source}, ${data.payment_method}, ${data.card_points_earned}, ${data.card_image_url}, ${data.discount_applied}, true, ${data.mp_payment_id})
    RETURNING *
  `;
  return rows[0] as Order;
}

// --- Pix e cartão pelo Mercado Pago (ver db/migration-mercadopago.sql e
// db/migration-mercadopago-cartao.sql) ---

export type MpPaymentMethod = 'pix' | 'cartao' | 'pix+cartao';

export type MpPaymentItem = {
  gameId: number | null;
  gameName: string;
  price: number;
  discountApplied: number;
  cardPoints: number;
  cardImageUrl: string | null;
  amazonJpUrl: string | null;
  // Comprado por um link exclusivo (oferta com preço especial): o token,
  // pra contar a compra no link quando o pedido for criado.
  offerToken?: string | null;
};

export type MpPaymentRecord = {
  id: string;
  status: string;
  total: string; // numeric comes back as string from postgres
  customer_email: string;
  referral_source: string | null;
  discount_credit_id: number | null;
  items: MpPaymentItem[];
  payment_method: MpPaymentMethod;
  // Pix + cartão (db/migration-pix-cartao.sql): na cobrança do Pix, quanto
  // do preço do jogo foi pago no Pix; na do cartão, o id da do Pix.
  split_pix_part: string | null;
  split_pix_id: string | null;
  // WhatsApp do cliente (db/migration-entrega-codigo.sql) — passado pros
  // pedidos quando o pagamento cai. Undefined antes da migração.
  customer_whatsapp?: string | null;
  processed_at: Date | null;
  created_at: Date;
};

export async function createMpPaymentRecord(data: {
  id: string;
  total: number;
  customer_email: string;
  discount_credit_id: number | null;
  items: MpPaymentItem[];
  payment_method: MpPaymentMethod;
  referral_source?: string | null;
  split_pix_part?: number | null;
  split_pix_id?: string | null;
}): Promise<void> {
  // As colunas do Pix + cartão só entram quando usadas: assim o Pix e o
  // cartão de sempre continuam funcionando mesmo antes de rodar a migração
  // db/migration-pix-cartao.sql.
  if (data.split_pix_part != null || data.split_pix_id != null) {
    await getSql()`
      INSERT INTO mp_payments (id, total, customer_email, discount_credit_id, items, payment_method, referral_source, split_pix_part, split_pix_id)
      VALUES (${data.id}, ${data.total}, ${data.customer_email}, ${data.discount_credit_id}, ${JSON.stringify(data.items)}::jsonb, ${data.payment_method}, ${data.referral_source ?? null}, ${data.split_pix_part ?? null}, ${data.split_pix_id ?? null})
      ON CONFLICT (id) DO NOTHING
    `;
    return;
  }
  await getSql()`
    INSERT INTO mp_payments (id, total, customer_email, discount_credit_id, items, payment_method, referral_source)
    VALUES (${data.id}, ${data.total}, ${data.customer_email}, ${data.discount_credit_id}, ${JSON.stringify(data.items)}::jsonb, ${data.payment_method}, ${data.referral_source ?? null})
    ON CONFLICT (id) DO NOTHING
  `;
}

export async function getMpPaymentRecord(id: string): Promise<MpPaymentRecord | null> {
  const rows = await getSql()`SELECT * FROM mp_payments WHERE id = ${id}`;
  return (rows[0] as MpPaymentRecord) ?? null;
}

// "Como você conheceu a loja?" é marcado na tela do Pix, depois que a
// cobrança já foi criada — a tela manda a resposta junto de cada consulta
// de status, até o pagamento ser processado.
export async function setMpPaymentReferralSource(id: string, referralSource: string | null): Promise<void> {
  await getSql()`
    UPDATE mp_payments SET referral_source = ${referralSource}
    WHERE id = ${id} AND processed_at IS NULL
  `;
}

export async function setMpPaymentStatus(id: string, status: string): Promise<void> {
  await getSql()`UPDATE mp_payments SET status = ${status} WHERE id = ${id}`;
}

// "Reserva" o processamento de um pagamento aprovado: só uma chamada
// consegue (o aviso do Mercado Pago e a tela do cliente podem chegar quase
// juntos) — as outras recebem null e não criam pedido em dobro.
export async function claimApprovedMpPayment(id: string): Promise<MpPaymentRecord | null> {
  const rows = await getSql()`
    UPDATE mp_payments SET status = 'approved', processed_at = now()
    WHERE id = ${id} AND processed_at IS NULL
    RETURNING *
  `;
  return (rows[0] as MpPaymentRecord) ?? null;
}

// Pix + cartão em que o Pix já caiu mas o cartão nunca foi pago (o cliente
// desistiu no meio): aparece no admin pra você devolver o Pix ou chamar o
// cliente. Só os de mais de 30 minutos — antes disso ele ainda pode estar
// digitando o cartão.
// Cobranças dos últimos dias que ainda não viraram pedido e podem ter sido
// pagas (sem as que já se sabe que não vão mais ser: expiradas,
// canceladas, devolvidas, valor errado). Usadas pra conferir de novo no
// Mercado Pago — ver reconcilePendingMercadoPagoPayments.
export async function getUnprocessedMpPayments(): Promise<MpPaymentRecord[]> {
  const rows = await getSql()`
    SELECT * FROM mp_payments
    WHERE processed_at IS NULL
      AND created_at > now() - interval '5 days'
      AND status NOT IN ('failed', 'canceled', 'expired', 'refunded', 'charged_back', 'amount_mismatch', 'paid_waiting_card')
    ORDER BY created_at DESC
    LIMIT 40
  `;
  return rows as MpPaymentRecord[];
}

export async function getStalledSplitPayments(): Promise<MpPaymentRecord[]> {
  const rows = await getSql()`
    SELECT * FROM mp_payments
    WHERE split_pix_part IS NOT NULL
      AND status = 'paid_waiting_card'
      AND processed_at IS NULL
      AND created_at < now() - interval '30 minutes'
    ORDER BY created_at DESC
    LIMIT 50
  `;
  return rows as MpPaymentRecord[];
}

// Desfaz a reserva acima se a criação dos pedidos falhar no meio, pra uma
// próxima tentativa (novo aviso ou nova consulta da tela) refazer.
export async function releaseMpPaymentClaim(id: string): Promise<void> {
  await getSql()`UPDATE mp_payments SET processed_at = NULL WHERE id = ${id}`;
}

// Pedido igual (mesmo e-mail, jogo e forma de pagamento) feito nos últimos
// minutos. Usado pra não registrar o mesmo pedido duas vezes quando o
// cliente aperta "confirmar" de novo depois de uma falha de conexão em que
// o primeiro envio, na verdade, já tinha dado certo.
export async function findRecentDuplicateOrder(
  email: string,
  gameName: string,
  paymentMethod: string,
  minutes = 10
): Promise<Order | null> {
  const rows = await getSql()`
    SELECT * FROM orders
    WHERE lower(customer_email) = lower(${email})
      AND game_name = ${gameName}
      AND payment_method = ${paymentMethod}
      AND created_at > now() - make_interval(mins => ${minutes})
    ORDER BY created_at DESC
    LIMIT 1
  `;
  return (rows[0] as Order) ?? null;
}

export async function getRecentOrders(limit = 100): Promise<Order[]> {
  const rows = await getSql()`
    SELECT * FROM orders ORDER BY created_at DESC LIMIT ${limit}
  `;
  return rows as Order[];
}

// Todos os pedidos (Pix ou crédito parcelado) de um e-mail específico,
// usados pra montar "Minha coleção" (ver app/cardActions.ts). Comparação
// sem diferenciar maiúsculas/minúsculas, porque e-mail não é case-sensitive
// na prática.
export async function getOrdersByEmail(email: string): Promise<Order[]> {
  const rows = await getSql()`
    SELECT * FROM orders
    WHERE lower(customer_email) = lower(${email})
    ORDER BY created_at DESC
  `;
  return rows as Order[];
}

// Todas as vendas, sem limite — o controle de vendas do admin filtra e soma
// tudo no navegador.
export async function getAllOrders(): Promise<Order[]> {
  const rows = await getSql()`SELECT * FROM orders ORDER BY created_at DESC`;
  return rows as Order[];
}

export type SaleFields = {
  game_id: number | null;
  game_name: string;
  price: number;
  customer_email: string | null;
  customer_name: string | null;
  customer_whatsapp: string | null;
  payment_method: string;
  status: string;
  cost: number | null;
  fee: number | null;
  notes: string | null;
  created_at: string; // ISO
};

// Edição completa de uma venda no controle de vendas.
export async function updateSale(id: number, f: SaleFields): Promise<void> {
  await getSql()`
    UPDATE orders SET
      game_id = ${f.game_id}, game_name = ${f.game_name}, price = ${f.price},
      customer_email = ${f.customer_email}, customer_name = ${f.customer_name},
      customer_whatsapp = ${f.customer_whatsapp}, payment_method = ${f.payment_method},
      cost = ${f.cost}, fee = ${f.fee}, notes = ${f.notes}, created_at = ${f.created_at},
      completed_at = CASE
        WHEN ${f.status} = 'concluido' THEN COALESCE(completed_at, now())
        ELSE NULL
      END,
      status = ${f.status}
    WHERE id = ${id}
  `;
}

// Venda feita fora do site (direct, WhatsApp, pessoalmente), lançada à mão.
export async function createManualSale(f: SaleFields): Promise<Order> {
  const rows = await getSql()`
    INSERT INTO orders (
      game_id, game_name, price, customer_email, customer_name, customer_whatsapp,
      payment_method, status, cost, fee, notes, created_at, source,
      card_points_earned, discount_applied, completed_at
    ) VALUES (
      ${f.game_id}, ${f.game_name}, ${f.price}, ${f.customer_email}, ${f.customer_name}, ${f.customer_whatsapp},
      ${f.payment_method}, ${f.status}, ${f.cost}, ${f.fee}, ${f.notes}, ${f.created_at}, 'manual',
      0, 0, ${f.status === 'concluido' ? new Date().toISOString() : null}
    )
    RETURNING *
  `;
  return rows[0] as Order;
}

// Só o custo — o campo rápido da lista de vendas.
export async function setSaleCost(id: number, cost: number | null): Promise<void> {
  await getSql()`UPDATE orders SET cost = ${cost} WHERE id = ${id}`;
}

// Muda o status de várias vendas de uma vez ("marcar como concluída").
export async function setSalesStatus(ids: number[], status: string): Promise<void> {
  if (ids.length === 0) return;
  await getSql()`
    UPDATE orders SET
      completed_at = CASE WHEN ${status} = 'concluido' THEN COALESCE(completed_at, now()) ELSE NULL END,
      status = ${status}
    WHERE id = ANY(${ids})
  `;
}

export async function getOrderById(id: number): Promise<Order | null> {
  const rows = await getSql()`SELECT * FROM orders WHERE id = ${id}`;
  return (rows[0] as Order) ?? null;
}

// Marca o pedido como entregue depois que o e-mail com a chave saiu (ver
// sendGameCodeAction em app/admin/actions.ts).
export async function markOrderCodeSent(id: number, code: string, via: 'email' | 'whatsapp'): Promise<void> {
  await getSql()`
    UPDATE orders
    SET status = 'codigo_enviado', delivered_code = ${code}, code_sent_at = now(), code_sent_via = ${via}
    WHERE id = ${id}
  `;
  // Chave entregue = venda concluída (sai de "Pedidos a entregar" e conta no
  // controle de vendas). Separado do UPDATE acima: antes de rodar
  // db/migration-controle-vendas.sql a coluna completed_at não existe, e o
  // envio da chave não pode falhar por isso.
  await getSql()`UPDATE orders SET status = 'concluido', completed_at = now() WHERE id = ${id}`.catch(() => {});
}

// WhatsApp opcional do cliente (ver lib/deliveryWhatsApp.ts). Gravado
// DEPOIS do pedido/cobrança já existir, num UPDATE separado: assim, se a
// migração db/migration-entrega-codigo.sql ainda não tiver rodado, só esse
// UPDATE falha (quem chama ignora o erro) e a compra continua normal.
export async function setOrderWhatsApp(id: number, whatsapp: string): Promise<void> {
  await getSql()`UPDATE orders SET customer_whatsapp = ${whatsapp} WHERE id = ${id}`;
}

// Corrige o contato do cliente num pedido (admin > Pedidos, quando o
// cliente digitou o e-mail ou o WhatsApp errado na compra).
export async function updateOrderContact(id: number, email: string, whatsapp: string | null): Promise<void> {
  await getSql()`UPDATE orders SET customer_email = ${email}, customer_whatsapp = ${whatsapp} WHERE id = ${id}`;
}

export async function setMpPaymentWhatsApp(id: string, whatsapp: string): Promise<void> {
  await getSql()`UPDATE mp_payments SET customer_whatsapp = ${whatsapp} WHERE id = ${id}`;
}

export async function deleteOrder(id: number): Promise<void> {
  await getSql()`DELETE FROM orders WHERE id = ${id}`;
}

// Confirma (ou desfaz a confirmação, se precisar corrigir um engano) os
// pontos de um pedido — chamada só pelo admin (ver confirmOrderPointsAction
// em app/admin/actions.ts), já que não existe outra forma de saber se o Pix
// realmente caiu na conta.
export async function setOrderCardPointsConfirmed(id: number, confirmed: boolean): Promise<void> {
  await getSql()`UPDATE orders SET card_points_confirmed = ${confirmed} WHERE id = ${id}`;
}

// --- Pontos e desconto de fidelidade ---
// (ver db/migration-loyalty-discounts.sql pra entender as tabelas)

export type PointAdjustment = {
  id: number;
  customer_email: string;
  points: number;
  note: string | null;
  created_at: Date;
};

// Ajuste manual de pontos — usado tanto por você no admin (correção,
// bônus) quanto pelo próprio sistema quando o cliente troca 5 pontos por
// um desconto (nesse caso `points` é negativo, ex: -5).
export async function createPointAdjustment(data: {
  customer_email: string;
  points: number;
  note: string | null;
}): Promise<PointAdjustment> {
  const rows = await getSql()`
    INSERT INTO point_adjustments (customer_email, points, note)
    VALUES (${data.customer_email}, ${data.points}, ${data.note})
    RETURNING *
  `;
  return rows[0] as PointAdjustment;
}

export async function getPointAdjustmentsByEmail(email: string): Promise<PointAdjustment[]> {
  const rows = await getSql()`
    SELECT * FROM point_adjustments WHERE lower(customer_email) = lower(${email}) ORDER BY created_at DESC
  `;
  return rows as PointAdjustment[];
}

// Soma de todos os ajustes manuais de um cliente (pode ser negativa) —
// usado no admin, em "🎖️ Clientes", pra somar ao total confirmado dos
// pedidos e chegar no total de pontos de verdade.
export async function getPointAdjustmentTotal(email: string): Promise<number> {
  const rows = await getSql()`
    SELECT COALESCE(SUM(points), 0)::int AS total FROM point_adjustments WHERE lower(customer_email) = lower(${email})
  `;
  return (rows[0]?.total as number) ?? 0;
}

// Soma de ajustes por cliente, de uma vez só — usado no admin em
// "🎖️ Clientes" pra somar ao total de cada um sem uma consulta por cliente.
export async function getAllPointAdjustmentTotals(): Promise<Record<string, number>> {
  const rows = await getSql()`
    SELECT lower(customer_email) AS email, COALESCE(SUM(points), 0)::int AS total
    FROM point_adjustments
    GROUP BY lower(customer_email)
  `;
  const result: Record<string, number> = {};
  for (const row of rows) {
    result[row.email as string] = row.total as number;
  }
  return result;
}

export type DiscountCredit = {
  id: number;
  customer_email: string;
  amount: string; // numeric comes back as string from postgres
  status: string;
  used_order_id: number | null;
  created_at: Date;
  used_at: Date | null;
};

export async function createDiscountCredit(email: string, amount: number): Promise<DiscountCredit> {
  const rows = await getSql()`
    INSERT INTO discount_credits (customer_email, amount)
    VALUES (${email}, ${amount})
    RETURNING *
  `;
  return rows[0] as DiscountCredit;
}

// O crédito de desconto disponível mais antigo de um cliente (ou null se
// não tiver nenhum) — é o que a tela de pagamento oferece pra usar.
export async function getAvailableDiscountCredit(email: string): Promise<DiscountCredit | null> {
  const rows = await getSql()`
    SELECT * FROM discount_credits
    WHERE lower(customer_email) = lower(${email}) AND status = 'available'
    ORDER BY created_at ASC
    LIMIT 1
  `;
  return (rows[0] as DiscountCredit) ?? null;
}

// Atualiza o valor de todos os créditos AINDA NÃO usados pro novo valor
// configurado (ver updateLoyaltyDiscountAmountAction em
// app/admin/actions.ts) — assim um cliente que já tinha um desconto
// guardado de antes não fica preso ao valor antigo quando você muda o
// valor padrão. Créditos já usados (status 'used') nunca são tocados —
// esses são histórico de pedidos de verdade, não "em aberto".
export async function updateAvailableDiscountCreditsAmount(amount: number): Promise<void> {
  await getSql()`
    UPDATE discount_credits SET amount = ${amount} WHERE status = 'available'
  `;
}

export async function markDiscountCreditUsed(id: number, orderId: number): Promise<void> {
  await getSql()`
    UPDATE discount_credits SET status = 'used', used_order_id = ${orderId}, used_at = now() WHERE id = ${id}
  `;
}

// Soma dos créditos de desconto ainda disponíveis por cliente, de uma vez
// só — usado no admin em "🎖️ Clientes" pra mostrar quem já tem um cupom
// pronto pra usar, antes de decidir dar (ou não) outro na mão.
export async function getAllAvailableDiscountCreditTotals(): Promise<Record<string, number>> {
  const rows = await getSql()`
    SELECT lower(customer_email) AS email, COALESCE(SUM(amount), 0)::numeric AS total
    FROM discount_credits
    WHERE status = 'available'
    GROUP BY lower(customer_email)
  `;
  const result: Record<string, number> = {};
  for (const row of rows) {
    result[row.email as string] = parseFloat(row.total as string);
  }
  return result;
}

// --- Links exclusivos (ver db/migration-private-offers.sql) ---

export type PrivateOffer = {
  token: string;
  game_id: number;
  price: string; // numeric vem como texto do postgres
  note: string | null;
  max_uses: number | null;
  uses: number;
  expires_at: Date | null;
  active: boolean;
  created_at: Date;
};

export async function createPrivateOffer(data: {
  token: string;
  game_id: number;
  price: number;
  note: string | null;
  max_uses: number | null;
  expires_at: Date | null;
}): Promise<void> {
  await getSql()`
    INSERT INTO private_offers (token, game_id, price, note, max_uses, expires_at)
    VALUES (${data.token}, ${data.game_id}, ${data.price}, ${data.note}, ${data.max_uses}, ${data.expires_at})
  `;
}

export async function getAllPrivateOffers(): Promise<PrivateOffer[]> {
  const rows = await getSql()`SELECT * FROM private_offers ORDER BY created_at DESC LIMIT 200`;
  return rows as PrivateOffer[];
}

// O link ainda vale? Ativo, dentro da validade e com compras sobrando.
export async function getValidPrivateOffer(token: string): Promise<PrivateOffer | null> {
  const rows = await getSql()`
    SELECT * FROM private_offers
    WHERE token = ${token}
      AND active
      AND (expires_at IS NULL OR expires_at > now())
      AND (max_uses IS NULL OR uses < max_uses)
  `;
  return (rows[0] as PrivateOffer) ?? null;
}

export async function setPrivateOfferActive(token: string, active: boolean): Promise<void> {
  await getSql()`UPDATE private_offers SET active = ${active} WHERE token = ${token}`;
}

// Conta uma compra paga pelo link (chamado quando o pedido é criado).
export async function incrementPrivateOfferUse(token: string): Promise<void> {
  await getSql()`UPDATE private_offers SET uses = uses + 1 WHERE token = ${token}`;
}

// --- Cards dos quizzes (ver db/migration-quiz-cards.sql) ---

export type QuizCard = { quiz: string; customer_email: string; result_id: string; created_at: Date };

// Dá o card do quiz pra essa conta, se ela ainda não tiver um. Devolve
// inserted: false (com o card que já existia) quando já tinha — é a chave
// primária (quiz, e-mail) que garante um por conta, mesmo com dois cliques
// ao mesmo tempo.
export async function claimQuizCard(
  quiz: string,
  email: string,
  resultId: string
): Promise<{ inserted: boolean; card: QuizCard }> {
  const lower = email.toLowerCase();
  const inserted = await getSql()`
    INSERT INTO quiz_cards (quiz, customer_email, result_id)
    VALUES (${quiz}, ${lower}, ${resultId})
    ON CONFLICT (quiz, customer_email) DO NOTHING
    RETURNING *
  `;
  if (inserted[0]) return { inserted: true, card: inserted[0] as QuizCard };
  const existing = await getSql()`SELECT * FROM quiz_cards WHERE quiz = ${quiz} AND customer_email = ${lower}`;
  return { inserted: false, card: existing[0] as QuizCard };
}

export async function getQuizCardsByEmail(email: string): Promise<QuizCard[]> {
  const rows = await getSql()`
    SELECT * FROM quiz_cards WHERE customer_email = ${email.toLowerCase()} ORDER BY created_at
  `;
  return rows as QuizCard[];
}

// --- Histórico dos quizzes (ver db/migration-quiz-results.sql) ---

export type QuizResultRow = { id: number; quiz: string; result_id: string; answers: number[]; created_at: Date };

export async function saveQuizResult(quiz: string, email: string, resultId: string, answers: number[]): Promise<void> {
  await getSql()`
    INSERT INTO quiz_results (quiz, customer_email, result_id, answers)
    VALUES (${quiz}, ${email.toLowerCase()}, ${resultId}, ${JSON.stringify(answers)}::jsonb)
  `;
}

export async function getQuizResultsByEmail(email: string, limit = 50): Promise<QuizResultRow[]> {
  const rows = await getSql()`
    SELECT id, quiz, result_id, answers, created_at FROM quiz_results
    WHERE customer_email = ${email.toLowerCase()}
    ORDER BY created_at DESC
    LIMIT ${limit}
  `;
  return rows as QuizResultRow[];
}
