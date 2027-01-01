'use server';

import { randomBytes } from 'crypto';
import { revalidatePath, revalidateTag } from 'next/cache';
import { redirect } from 'next/navigation';
import { uploadImageBuffer, deleteImageByUrl } from '@/lib/supabaseAdmin';
import { compressImage } from '@/lib/imageResize';
import {
  checkPassword,
  createSession,
  destroySession,
  isAuthenticated
} from '@/lib/auth';
import {
  createGame,
  updateGame,
  deleteGame,
  setArchived,
  getGameById,
  setReviewApproved,
  setReviewFeatured,
  deleteReview,
  deleteOrder,
  getOrderById,
  markOrderCodeSent,
  updateOrderContact,
  setOrderCardPointsConfirmed,
  createPointAdjustment,
  createDiscountCredit,
  updateAvailableDiscountCreditsAmount,
  getSiteSetting,
  setSiteSetting,
  createPrivateOffer,
  setPrivateOfferActive,
  REVIEWS_BANNER_KEY,
  LOYALTY_DISCOUNT_AMOUNT_KEY,
  FEATURED_FRANCHISE_ENABLED_KEY,
  FEATURED_FRANCHISE_KEY,
  FEATURED_FRANCHISE_LABEL_KEY,
  type Platform,
  type GameType
} from '@/lib/db';
import { MP_CARD_FEE_KEY, MP_PIX_FEE_KEY } from '@/lib/paymentFees';
import { buildDeliveryHtml, buildDeliverySubject, buildDeliveryText } from '@/lib/deliveryEmail';
import { buildWhatsAppContactLink } from '@/lib/whatsapp';
import { isValidEmail, normalizeWhatsApp } from '@/lib/validation';

const PLATFORMS: Platform[] = ['switch1', 'switch2', 'both'];
const GAME_TYPES: GameType[] = ['base', 'dlc', 'update'];
const MAX_SCREENSHOTS = 10;

// As capturas de tela já chegam como URLs prontas (o navegador faz o upload
// direto pro Supabase Storage antes de enviar o formulário — veja o
// componente ScreenshotsField no AdminClient.tsx), então aqui é só ler a
// lista de campos hidden "screenshots" que o formulário manda.
function parseScreenshots(formData: FormData): string[] {
  return formData
    .getAll('screenshots')
    .map((v) => String(v).trim())
    .filter(Boolean)
    .slice(0, MAX_SCREENSHOTS);
}

function parsePlatform(value: FormDataEntryValue | null): Platform {
  const v = String(value || '');
  return (PLATFORMS as string[]).includes(v) ? (v as Platform) : 'switch2';
}

function parseGameType(value: FormDataEntryValue | null): GameType {
  const v = String(value || '');
  return (GAME_TYPES as string[]).includes(v) ? (v as GameType) : 'base';
}

// O link de pagamento parcelado é opcional e, quando preenchido, precisa
// ser um link de verdade (http/https) — senão o botão "Crédito parcelado"
// no catálogo abriria algo quebrado.
function parseCreditPaymentUrl(formData: FormData): { value: string | null; error: string | null } {
  const raw = String(formData.get('creditPaymentUrl') || '').trim();
  if (!raw) return { value: null, error: null };
  if (!/^https?:\/\//i.test(raw)) {
    return { value: null, error: 'O link de pagamento parcelado precisa começar com http:// ou https://.' };
  }
  return { value: raw, error: null };
}

// Link do jogo na Amazon Japão (opcional): vai no aviso de venda do
// Telegram. Mesma regra do link de crédito: se preenchido, tem que ser um
// link de verdade.
function parseAmazonJpUrl(formData: FormData): { value: string | null; error: string | null } {
  const raw = String(formData.get('amazonJpUrl') || '').trim();
  if (!raw) return { value: null, error: null };
  if (!/^https?:\/\//i.test(raw)) {
    return { value: null, error: 'O link da Amazon Japão precisa começar com http:// ou https://.' };
  }
  return { value: raw, error: null };
}

// Preço promocional (opcional): vazio = sem promoção. Quando preenchido,
// precisa ser maior que zero e menor que o preço normal — senão não seria
// promoção.
function parsePromoPrice(formData: FormData, price: number): { value: number | null; error: string | null } {
  const raw = String(formData.get('promoPrice') || '').trim();
  if (!raw) return { value: null, error: null };
  const value = parseFloat(raw.replace(',', '.'));
  if (Number.isNaN(value) || value <= 0) return { value: null, error: 'Preço promocional inválido.' };
  if (!Number.isNaN(price) && value >= price) {
    return {
      value: null,
      error: `O preço promocional precisa ser menor que o preço normal (R$ ${price.toFixed(2).replace('.', ',')}).`
    };
  }
  return { value, error: null };
}

// Pontos do card colecionável desse jogo — um número inteiro de 1 a 5 (o
// máximo de "gemas" que o card mostra, ver CollectibleCard.tsx). Qualquer
// valor fora da faixa é limitado (clamp) pros extremos, em vez de dar erro
// — é só um detalhe de exibição, não vale travar o formulário por isso.
function parseCardPoints(formData: FormData): number {
  const raw = parseInt(String(formData.get('cardPoints') || '1'), 10);
  if (Number.isNaN(raw)) return 1;
  return Math.min(5, Math.max(1, raw));
}

// Server Actions can be invoked directly (e.g. a crafted request to the
// action's endpoint), bypassing whatever check ran on the page that
// rendered the button — so every mutating action re-checks auth itself
// rather than trusting that the caller only reached this code through an
// already-protected page.
async function requireAuth(): Promise<void> {
  const authed = await isAuthenticated();
  if (!authed) {
    redirect('/admin/login');
  }
}

export type LoginState = { error: string | null };

export async function loginAction(
  _prevState: LoginState,
  formData: FormData
): Promise<LoginState> {
  const password = String(formData.get('password') || '');
  const ok = await checkPassword(password);
  if (!ok) {
    return { error: 'Senha incorreta. Tente de novo.' };
  }
  await createSession();
  redirect('/admin');
}

export async function logoutAction(): Promise<void> {
  await destroySession();
  redirect('/admin/login');
}

async function uploadImageIfPresent(formData: FormData): Promise<string | null | undefined> {
  const file = formData.get('image');
  if (!file || !(file instanceof File) || file.size === 0) {
    // no new image chosen — caller decides whether to keep the existing one
    return undefined;
  }
  // Capas são sempre mostradas pequenas (cards, miniaturas) — não faz
  // sentido guardar (e reenviar pra cada visitante) a foto original em
  // resolução de câmera. 900px já é mais do que suficiente mesmo em telas
  // retina, e o WebP fica bem mais leve que o JPEG/PNG original.
  const originalBytes = Buffer.from(await file.arrayBuffer());
  const { buffer, contentType, extension } = await compressImage(originalBytes, 900, 80);

  return uploadImageBuffer(`games/${Date.now()}-capa.${extension}`, buffer, contentType);
}

async function uploadBannerImageIfPresent(formData: FormData): Promise<string | null | undefined> {
  const file = formData.get('bannerImage');
  if (!file || !(file instanceof File) || file.size === 0) {
    return undefined;
  }
  // Os banners (Destaque da semana / Mais aguardados) são bem mais largos
  // que os cards do catálogo, então essa imagem pode ficar um pouco maior
  // que a capa (900px) sem pesar muito — ainda é uma fração do tamanho de
  // uma foto original.
  const originalBytes = Buffer.from(await file.arrayBuffer());
  const { buffer, contentType, extension } = await compressImage(originalBytes, 1400, 78);

  return uploadImageBuffer(`games/${Date.now()}-banner.${extension}`, buffer, contentType);
}

export type GameFormState = { error: string | null };

export async function createGameAction(
  _prevState: GameFormState,
  formData: FormData
): Promise<GameFormState> {
  await requireAuth();

  const name = String(formData.get('name') || '').trim();
  const priceRaw = String(formData.get('price') || '0');
  const price = parseFloat(priceRaw.replace(',', '.'));
  const originalPriceRaw = String(formData.get('originalPrice') || '').trim();
  const originalPrice = originalPriceRaw ? parseFloat(originalPriceRaw.replace(',', '.')) : null;
  const hasBadge = formData.get('hasBadge') === 'on';
  const badgeText = String(formData.get('badgeText') || 'TOP').trim() || 'TOP';
  const badgeColor = String(formData.get('badgeColor') || '#4ef05f');
  const franchise = String(formData.get('franchise') || '').trim() || null;
  const platform = parsePlatform(formData.get('platform'));
  const gameType = parseGameType(formData.get('gameType'));
  const isFeatured = formData.get('isFeatured') === 'on';
  const isBestseller = formData.get('isBestseller') === 'on';
  const isUpcoming = formData.get('isUpcoming') === 'on';
  const description = String(formData.get('description') || '').trim() || null;
  const screenshots = parseScreenshots(formData);
  const { value: creditPaymentUrl, error: creditPaymentUrlError } = parseCreditPaymentUrl(formData);
  const { value: amazonJpUrl, error: amazonJpUrlError } = parseAmazonJpUrl(formData);
  const { value: promoPrice, error: promoPriceError } = parsePromoPrice(formData, price);
  const cardPoints = parseCardPoints(formData);
  const discountEligible = formData.get('discountEligible') === 'on';
  const autoPrice = formData.get('autoPrice') === 'on';

  if (!name) return { error: 'Digite o nome do jogo.' };
  if (Number.isNaN(price) || price < 0) return { error: 'Preço inválido.' };
  if (originalPrice !== null && (Number.isNaN(originalPrice) || originalPrice < 0)) {
    return { error: 'Preço original inválido.' };
  }
  if (creditPaymentUrlError) return { error: creditPaymentUrlError };
  if (amazonJpUrlError) return { error: amazonJpUrlError };
  if (promoPriceError) return { error: promoPriceError };

  const imageUrl = (await uploadImageIfPresent(formData)) ?? null;
  const bannerImageUrl = (await uploadBannerImageIfPresent(formData)) ?? null;

  await createGame({
    name,
    price,
    original_price: originalPrice,
    image_url: imageUrl,
    banner_image_url: bannerImageUrl,
    has_badge: hasBadge,
    badge_text: badgeText,
    badge_color: badgeColor,
    franchise,
    platform,
    game_type: gameType,
    is_featured: isFeatured,
    is_bestseller: isBestseller,
    is_upcoming: isUpcoming,
    description,
    screenshots,
    credit_payment_url: creditPaymentUrl,
    card_points: cardPoints,
    discount_eligible: discountEligible,
    amazon_jp_url: amazonJpUrl,
    promo_price: promoPrice,
    auto_price: autoPrice
  });

  revalidatePath('/admin');
  revalidatePath('/', 'layout');
  revalidateTag('games', { expire: 0 });
  return { error: null };
}

export async function updateGameAction(
  _prevState: GameFormState,
  formData: FormData
): Promise<GameFormState> {
  await requireAuth();

  const id = parseInt(String(formData.get('id') || ''), 10);
  const name = String(formData.get('name') || '').trim();
  const priceRaw = String(formData.get('price') || '0');
  const price = parseFloat(priceRaw.replace(',', '.'));
  const originalPriceRaw = String(formData.get('originalPrice') || '').trim();
  const originalPrice = originalPriceRaw ? parseFloat(originalPriceRaw.replace(',', '.')) : null;
  const hasBadge = formData.get('hasBadge') === 'on';
  const badgeText = String(formData.get('badgeText') || 'TOP').trim() || 'TOP';
  const badgeColor = String(formData.get('badgeColor') || '#4ef05f');
  const removeImage = formData.get('removeImage') === 'on';
  const removeBannerImage = formData.get('removeBannerImage') === 'on';
  const franchise = String(formData.get('franchise') || '').trim() || null;
  const platform = parsePlatform(formData.get('platform'));
  const gameType = parseGameType(formData.get('gameType'));
  const isFeatured = formData.get('isFeatured') === 'on';
  const isBestseller = formData.get('isBestseller') === 'on';
  const isUpcoming = formData.get('isUpcoming') === 'on';
  const description = String(formData.get('description') || '').trim() || null;
  const screenshots = parseScreenshots(formData);
  const { value: creditPaymentUrl, error: creditPaymentUrlError } = parseCreditPaymentUrl(formData);
  const { value: amazonJpUrl, error: amazonJpUrlError } = parseAmazonJpUrl(formData);
  const { value: promoPrice, error: promoPriceError } = parsePromoPrice(formData, price);
  const cardPoints = parseCardPoints(formData);
  const discountEligible = formData.get('discountEligible') === 'on';
  const autoPrice = formData.get('autoPrice') === 'on';

  if (!id) return { error: 'Jogo inválido.' };
  if (!name) return { error: 'Digite o nome do jogo.' };
  if (Number.isNaN(price) || price < 0) return { error: 'Preço inválido.' };
  if (originalPrice !== null && (Number.isNaN(originalPrice) || originalPrice < 0)) {
    return { error: 'Preço original inválido.' };
  }
  if (creditPaymentUrlError) return { error: creditPaymentUrlError };
  if (amazonJpUrlError) return { error: amazonJpUrlError };
  if (promoPriceError) return { error: promoPriceError };

  const existing = await getGameById(id);
  if (!existing) return { error: 'Jogo não encontrado.' };

  let imageUrl: string | null = existing.image_url;
  const newImageUrl = await uploadImageIfPresent(formData);
  if (newImageUrl !== undefined) {
    // a new file was uploaded — replace, and clean up the old blob if any
    if (existing.image_url) {
      await deleteImageByUrl(existing.image_url).catch(() => {});
    }
    imageUrl = newImageUrl;
  } else if (removeImage) {
    if (existing.image_url) {
      await deleteImageByUrl(existing.image_url).catch(() => {});
    }
    imageUrl = null;
  }

  let bannerImageUrl: string | null = existing.banner_image_url;
  const newBannerImageUrl = await uploadBannerImageIfPresent(formData);
  if (newBannerImageUrl !== undefined) {
    if (existing.banner_image_url) {
      await deleteImageByUrl(existing.banner_image_url).catch(() => {});
    }
    bannerImageUrl = newBannerImageUrl;
  } else if (removeBannerImage) {
    if (existing.banner_image_url) {
      await deleteImageByUrl(existing.banner_image_url).catch(() => {});
    }
    bannerImageUrl = null;
  }

  // Qualquer captura de tela que estava salva antes mas não veio na lista
  // nova foi removida pelo admin — apaga o arquivo do Vercel Blob também,
  // senão ele fica ocupando espaço pra sempre sem ninguém usar.
  const removedScreenshots = existing.screenshots.filter((url) => !screenshots.includes(url));
  await Promise.all(removedScreenshots.map((url) => deleteImageByUrl(url).catch(() => {})));

  await updateGame(id, {
    name,
    price,
    original_price: originalPrice,
    image_url: imageUrl,
    banner_image_url: bannerImageUrl,
    has_badge: hasBadge,
    badge_text: badgeText,
    badge_color: badgeColor,
    franchise,
    platform,
    game_type: gameType,
    is_featured: isFeatured,
    is_bestseller: isBestseller,
    is_upcoming: isUpcoming,
    description,
    screenshots,
    credit_payment_url: creditPaymentUrl,
    card_points: cardPoints,
    discount_eligible: discountEligible,
    amazon_jp_url: amazonJpUrl,
    promo_price: promoPrice,
    auto_price: autoPrice
  });

  revalidatePath('/admin');
  revalidatePath('/', 'layout');
  revalidateTag('games', { expire: 0 });
  return { error: null };
}

export async function archiveGameAction(id: number, archived: boolean): Promise<void> {
  await requireAuth();
  await setArchived(id, archived);
  revalidatePath('/admin');
  revalidatePath('/', 'layout');
  revalidateTag('games', { expire: 0 });
}

export async function deleteGameAction(id: number): Promise<void> {
  await requireAuth();
  const existing = await getGameById(id);
  if (existing?.image_url) {
    await deleteImageByUrl(existing.image_url).catch(() => {});
  }
  if (existing?.banner_image_url) {
    await deleteImageByUrl(existing.banner_image_url).catch(() => {});
  }
  if (existing?.screenshots.length) {
    await Promise.all(existing.screenshots.map((url) => deleteImageByUrl(url).catch(() => {})));
  }
  await deleteGame(id);
  revalidatePath('/admin');
  revalidatePath('/', 'layout');
  revalidateTag('games', { expire: 0 });
}

export async function approveReviewAction(id: number): Promise<void> {
  await requireAuth();
  await setReviewApproved(id, true);
  revalidatePath('/admin');
  revalidatePath('/', 'layout');
  revalidateTag('reviews', { expire: 0 });
}

export async function deleteReviewAction(id: number): Promise<void> {
  await requireAuth();
  await deleteReview(id);
  revalidatePath('/admin');
  revalidatePath('/', 'layout');
  revalidateTag('reviews', { expire: 0 });
}

export async function setReviewFeaturedAction(id: number, featured: boolean): Promise<void> {
  await requireAuth();
  await setReviewFeatured(id, featured);
  revalidatePath('/admin');
  revalidatePath('/', 'layout');
  revalidateTag('reviews', { expire: 0 });
}

// Apaga um registro do histórico de pedidos (ex: depois de já ter
// conversado com o cliente no WhatsApp e resolvido tudo, pra deixar a lista
// limpa). Isso NÃO cancela nem estorna nada — é só um histórico local, sem
// ligação com pagamento de verdade.
export async function deleteOrderAction(id: number): Promise<void> {
  await requireAuth();
  await deleteOrder(id);
  revalidatePath('/admin');
}

// Envia pro cliente o e-mail com a chave do jogo — botão "Enviar ao
// cliente" em /admin > Pedidos. O e-mail já sai montado com os dados do
// pedido (ver lib/deliveryEmail.ts); você só cola a chave.
//
// Sai pelo mesmo Resend do aviso de novo pedido (RESEND_API_KEY), mas pra
// mandar pra QUALQUER cliente o Resend exige um domínio verificado — por
// isso o remetente vem de STORE_FROM_EMAIL (ex: "XAN Switch
// <pedidos@xanswitch.com.br>"). Ver .env.example.
//
// Pode ser chamado de novo pro mesmo pedido (botão "Reenviar"), ex: se o
// cliente disser que não recebeu ou se você mandou a chave errada.
export async function sendGameCodeAction(
  orderId: number,
  rawCode: string
): Promise<{ ok: boolean; message: string }> {
  await requireAuth();

  const code = String(rawCode ?? '').trim();
  if (!code) return { ok: false, message: 'Cole a chave do jogo antes de enviar.' };
  if (code.length > 500) return { ok: false, message: 'A chave está grande demais — confira o que foi colado.' };

  const order = await getOrderById(orderId);
  if (!order) return { ok: false, message: 'Pedido não encontrado (talvez tenha sido apagado).' };
  const to = order.customer_email?.trim();
  if (!to) return { ok: false, message: 'Esse pedido não tem e-mail do cliente.' };

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.STORE_FROM_EMAIL;
  if (!apiKey) return { ok: false, message: 'Falta configurar RESEND_API_KEY na Vercel.' };
  if (!from) {
    return {
      ok: false,
      message:
        'Falta configurar STORE_FROM_EMAIL na Vercel (ex: XAN Switch <pedidos@xanswitch.com.br>), com o domínio verificado no Resend.'
    };
  }

  const data = {
    orderId: order.id,
    gameName: order.game_name,
    price: parseFloat(order.price),
    code,
    whatsappUrl: buildWhatsAppContactLink()
  };
  const replyTo = process.env.STORE_REPLY_TO_EMAIL || process.env.ORDER_NOTIFICATION_EMAIL;

  let res: Response;
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from,
        to,
        ...(replyTo ? { reply_to: replyTo } : {}),
        subject: buildDeliverySubject(order.game_name),
        html: buildDeliveryHtml(data),
        text: buildDeliveryText(data)
      })
    });
  } catch (err) {
    console.error('[entrega] Falha de conexão com o Resend:', err);
    return { ok: false, message: 'Não deu pra falar com o Resend agora. Tente de novo em instantes.' };
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    console.error(`[entrega] Resend respondeu ${res.status}: ${body}`);
    if (res.status === 403) {
      return {
        ok: false,
        message:
          'O Resend recusou o envio (403). Normalmente é porque o domínio do STORE_FROM_EMAIL ainda não foi verificado no Resend.'
      };
    }
    return { ok: false, message: `O Resend recusou o envio (${res.status}). Nada foi enviado ao cliente.` };
  }

  try {
    await markOrderCodeSent(order.id, code, 'email');
  } catch (err) {
    console.error('[entrega] E-mail enviado, mas falhou ao marcar o pedido:', err);
    revalidatePath('/admin');
    return {
      ok: true,
      message:
        'E-mail enviado! Mas o pedido não foi marcado como entregue — rode db/migration-entrega-codigo.sql no Neon.'
    };
  }

  revalidatePath('/admin');
  return { ok: true, message: `E-mail enviado para ${to}.` };
}

// Pedido em que o cliente informou WhatsApp: o admin abre o WhatsApp (link
// wa.me) com a mensagem e a chave já escritas — é só apertar enviar lá. O
// site não consegue saber se você realmente apertou enviar no WhatsApp,
// então esta ação só registra que a chave foi entregue por lá (status,
// chave e horário), igual ao envio por e-mail.
export async function markCodeSentByWhatsAppAction(
  orderId: number,
  rawCode: string
): Promise<{ ok: boolean; message: string }> {
  await requireAuth();
  const code = String(rawCode ?? '').trim();
  if (!code) return { ok: false, message: 'Cole a chave do jogo antes de enviar.' };
  if (code.length > 500) return { ok: false, message: 'A chave está grande demais — confira o que foi colado.' };
  try {
    await markOrderCodeSent(orderId, code, 'whatsapp');
  } catch (err) {
    console.error('[entrega] Falha ao marcar o pedido como entregue pelo WhatsApp:', err);
    return {
      ok: false,
      message: 'O WhatsApp abriu, mas o pedido não foi marcado como entregue — rode db/migration-entrega-codigo.sql no Neon.'
    };
  }
  revalidatePath('/admin');
  return { ok: true, message: 'Marcado como enviado pelo WhatsApp.' };
}

// Corrige o e-mail e/ou o WhatsApp do cliente num pedido (ele digitou
// errado na compra) — depois é só reenviar o código pelo contato certo.
// WhatsApp vazio = entrega por e-mail.
export async function updateOrderContactAction(
  orderId: number,
  rawEmail: string,
  rawWhatsApp: string
): Promise<{ ok: boolean; message: string }> {
  await requireAuth();
  const email = String(rawEmail ?? '').trim();
  if (!isValidEmail(email)) return { ok: false, message: 'E-mail inválido. Confira o que foi digitado.' };
  const typed = String(rawWhatsApp ?? '').trim();
  const whatsapp = typed ? normalizeWhatsApp(typed) : null;
  if (typed && !whatsapp) return { ok: false, message: 'WhatsApp inválido. Use DDD + número, ex: (21) 99999-8888.' };
  try {
    await updateOrderContact(orderId, email, whatsapp);
  } catch (err) {
    console.error('[pedidos] Falha ao corrigir o contato:', err);
    return { ok: false, message: 'Não deu pra salvar o contato. Tente de novo.' };
  }
  revalidatePath('/admin');
  return { ok: true, message: 'Contato corrigido.' };
}

// Confirma (ou desmarca, caso você clique por engano) os pontos do card
// colecionável de um pedido. Existe porque não há gateway de pagamento —
// o "Já paguei" do cliente é uma declaração, não uma confirmação de
// verdade — então os pontos só contam pro total do cliente depois que você
// mesma confirmar aqui que o Pix realmente caiu na conta.
export async function confirmOrderPointsAction(id: number, confirmed: boolean): Promise<void> {
  await requireAuth();
  await setOrderCardPointsConfirmed(id, confirmed);
  revalidatePath('/admin');
}

// Ajuste manual de pontos de um cliente — em "🎖️ Clientes" no admin. `points`
// pode ser negativo (ex: pra corrigir um engano). Fica registrado como um
// lançamento à parte (não mexe em pedido nenhum), então o histórico de por
// que o total mudou nunca se perde.
export async function adjustClientPointsAction(email: string, points: number, note: string): Promise<void> {
  await requireAuth();
  if (!email.trim() || !Number.isFinite(points) || points === 0) return;
  await createPointAdjustment({ customer_email: email.trim(), points: Math.round(points), note: note.trim() || null });
  revalidatePath('/admin');
}

// Valor em reais de um crédito de desconto (trocado a cada 5 pontos) — ver
// "🎖️ Clientes" no admin e getDiscountAmount em app/cardActions.ts. Também
// atualiza na hora todo crédito que algum cliente já tenha guardado e
// ainda não usou, pra nunca ficar "fora de sincronia" com o que a página
// do jogo mostra. Créditos já usados (histórico) não são tocados.
export async function updateLoyaltyDiscountAmountAction(amount: number): Promise<{ error: string | null }> {
  await requireAuth();
  if (!Number.isFinite(amount) || amount <= 0) {
    return { error: 'Digite um valor válido, maior que zero.' };
  }
  await setSiteSetting(LOYALTY_DISCOUNT_AMOUNT_KEY, amount.toFixed(2));
  await updateAvailableDiscountCreditsAmount(amount);
  revalidatePath('/admin');
  revalidatePath('/', 'layout');
  return { error: null };
}

// Taxas do Mercado Pago repassadas ao cliente (ver lib/paymentFees.ts):
// a porcentagem que o Mercado Pago cobra de você no cartão e no Pix, pro
// site cobrar o suficiente pra você receber o preço inteiro. 0 = sem
// repasse. Vale pras próximas cobranças; as já feitas não mudam.
export async function updatePaymentFeesAction(card: number, pix: number): Promise<{ error: string | null }> {
  await requireAuth();
  const valid = (n: number) => Number.isFinite(n) && n >= 0 && n < 50;
  if (!valid(card) || !valid(pix)) {
    return { error: 'Digite porcentagens entre 0 e 50 (ex: 4,98).' };
  }
  await setSiteSetting(MP_CARD_FEE_KEY, card.toFixed(2));
  await setSiteSetting(MP_PIX_FEE_KEY, pix.toFixed(2));
  revalidatePath('/admin');
  return { error: null };
}

// Cupom de desconto dado manualmente pra um cliente — pra quando algo dá
// errado no resgate normal (por pontos, direto na página do jogo) e você
// precisa compensar na mão. Diferente da troca por pontos, esse cupom NÃO
// desconta pontos do cliente — é um crédito à parte, que ele pode usar na
// próxima compra de um jogo elegível, igual qualquer outro crédito de
// fidelidade (ver createDiscountCredit em lib/db.ts).
export async function createManualDiscountCreditAction(email: string, amount: number): Promise<{ error: string | null }> {
  await requireAuth();
  if (!email.trim()) {
    return { error: 'Digite o e-mail do cliente.' };
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    return { error: 'Digite um valor válido, maior que zero.' };
  }
  await createDiscountCredit(email.trim(), amount);
  revalidatePath('/admin');
  return { error: null };
}

// Botão de franquia em destaque, do lado de "Ver avaliações" no catálogo —
// pra divulgar uma promoção específica (ex: "🔥 Jogos de Zelda"). enabled
// controla só se o botão aparece; franchise e label continuam guardados
// mesmo desativado, pra não precisar configurar tudo de novo da próxima
// vez. label vazio cai no texto padrão "🔥 Jogos de {franchise}" (ver
// loadCatalogData em lib/catalogData.ts).
export async function updateFeaturedFranchiseAction(
  enabled: boolean,
  franchise: string,
  label: string
): Promise<{ error: string | null }> {
  await requireAuth();
  if (enabled && !franchise.trim()) {
    return { error: 'Escolha uma franquia pra ativar o botão.' };
  }
  await setSiteSetting(FEATURED_FRANCHISE_ENABLED_KEY, enabled ? 'true' : 'false');
  await setSiteSetting(FEATURED_FRANCHISE_KEY, franchise.trim() || null);
  await setSiteSetting(FEATURED_FRANCHISE_LABEL_KEY, label.trim() || null);
  revalidatePath('/admin');
  revalidatePath('/', 'layout');
  return { error: null };
}

// Banner fino que aparece no lugar das avaliações na página principal — só
// uma imagem, que você troca quando quiser (as avaliações continuam
// existindo, só que atrás do botão "Ver avaliações" — ver ReviewsModal em
// CatalogClient.tsx).
export async function updateReviewsBannerAction(formData: FormData): Promise<{ error: string | null }> {
  await requireAuth();
  const file = formData.get('image');
  if (!file || !(file instanceof File) || file.size === 0) {
    return { error: 'Escolha uma imagem.' };
  }
  const originalBytes = Buffer.from(await file.arrayBuffer());
  // Um banner largo e baixo (mais fino que os de Destaque da semana) — o
  // mesmo tratamento de compressão dos outros banners do site.
  const { buffer, contentType, extension } = await compressImage(originalBytes, 1600, 78);
  const url = await uploadImageBuffer(`site/${Date.now()}-banner-avaliacoes.${extension}`, buffer, contentType);

  const previousUrl = await getSiteSetting(REVIEWS_BANNER_KEY);
  await setSiteSetting(REVIEWS_BANNER_KEY, url);
  if (previousUrl) {
    await deleteImageByUrl(previousUrl).catch(() => {});
  }

  revalidatePath('/admin');
  revalidatePath('/', 'layout');
  return { error: null };
}

export async function removeReviewsBannerAction(): Promise<void> {
  await requireAuth();
  const previousUrl = await getSiteSetting(REVIEWS_BANNER_KEY);
  await setSiteSetting(REVIEWS_BANNER_KEY, null);
  if (previousUrl) {
    await deleteImageByUrl(previousUrl).catch(() => {});
  }
  revalidatePath('/admin');
  revalidatePath('/', 'layout');
}

// --- Links exclusivos (ver db/migration-private-offers.sql) ---

// Cria um link /oferta/<token> com um preço especial pra um jogo. O token é
// aleatório e longo o bastante pra ninguém adivinhar. maxUses null = sem
// limite de compras; expiresInDays null = não vence.
export async function createPrivateOfferAction(
  gameId: number,
  price: number,
  maxUses: number | null,
  expiresInDays: number | null,
  note: string
): Promise<{ error: string | null; token?: string }> {
  await requireAuth();
  const game = await getGameById(gameId).catch(() => null);
  if (!game || game.archived) return { error: 'Escolha um jogo do catálogo.' };
  const rounded = Math.round(price * 100) / 100;
  if (!Number.isFinite(rounded) || rounded < 1) return { error: 'Digite um preço de pelo menos R$ 1,00.' };
  if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1)) {
    return { error: 'Quantidade de compras precisa ser 1 ou mais (ou deixe sem limite).' };
  }
  if (expiresInDays !== null && (!Number.isFinite(expiresInDays) || expiresInDays <= 0)) {
    return { error: 'Validade precisa ser de pelo menos 1 dia (ou deixe sem validade).' };
  }
  const token = randomBytes(12).toString('base64url');
  try {
    await createPrivateOffer({
      token,
      game_id: gameId,
      price: rounded,
      note: note.trim() || null,
      max_uses: maxUses,
      expires_at: expiresInDays !== null ? new Date(Date.now() + expiresInDays * 86400000) : null
    });
  } catch (err) {
    console.error('[admin] Falha ao criar link exclusivo:', err);
    return { error: 'Não foi possível criar o link. Já rodou o db/migration-private-offers.sql no Neon?' };
  }
  revalidatePath('/admin');
  return { error: null, token };
}

export async function setPrivateOfferActiveAction(token: string, active: boolean): Promise<void> {
  await requireAuth();
  await setPrivateOfferActive(token, active);
  revalidatePath('/admin');
}
