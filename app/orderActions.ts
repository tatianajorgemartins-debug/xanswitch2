'use server';

import { after } from 'next/server';
import {
  createOrder,
  findRecentDuplicateOrder,
  getGameById,
  getAvailableDiscountCredit,
  markDiscountCreditUsed,
  setOrderWhatsApp
} from '@/lib/db';
import { readDeliveryWhatsApp } from '@/lib/deliveryWhatsApp';
import { notifyNewOrder } from '@/lib/notifications';
import { isValidEmail, isValidReferralSource } from '@/lib/validation';
import { verifyAccessToken } from '@/lib/supabaseAuthServer';

export type ConfirmOrderResult = { ok: true } | { ok: false; error: string };

// "Outro" (ou qualquer valor fora da lista) vira null — a resposta é
// sempre opcional, então um valor inesperado (ex: alguém chamando a Server
// Action diretamente) só é ignorado, nunca barra o pedido.
function sanitizeReferralSource(value: string | null): string | null {
  return value && isValidReferralSource(value) ? value : null;
}

// Guarda nos pedidos o WhatsApp que o cliente informou na compra (se
// informou — ver lib/deliveryWhatsApp.ts). Nunca derruba o pedido: antes de
// rodar db/migration-entrega-codigo.sql esse UPDATE falha e é só ignorado.
async function attachWhatsApp(orderIds: number[], whatsapp: string | null): Promise<void> {
  if (!whatsapp) return;
  await Promise.all(
    orderIds.map((id) =>
      setOrderWhatsApp(id, whatsapp).catch((err) => {
        console.error('[pedidos] Não deu pra guardar o WhatsApp do pedido (rodou db/migration-entrega-codigo.sql?):', err);
      })
    )
  );
}

// Busca, direto no banco (não confia no que o navegador mandou), os dados
// do jogo no momento da compra: quantos pontos o card vale, qual é a capa
// atual, e se esse jogo aceita desconto de fidelidade. Assim o pedido
// sempre reflete o jogo de verdade, mesmo que o cliente tenha ficado com a
// tela aberta um tempo antes de confirmar. Se o jogo não existir mais
// (raro — foi excluído do catálogo nesse meio tempo), o pedido é salvo sem
// card e sem desconto em vez de falhar o pedido inteiro por causa disso.
async function snapshotGameForOrder(
  gameId: number | null
): Promise<{ points: number; imageUrl: string | null; discountEligible: boolean; amazonJpUrl: string | null }> {
  if (!gameId) return { points: 0, imageUrl: null, discountEligible: false, amazonJpUrl: null };
  const game = await getGameById(gameId);
  if (!game) return { points: 0, imageUrl: null, discountEligible: false, amazonJpUrl: null };
  return {
    points: game.card_points,
    imageUrl: game.image_url,
    discountEligible: game.discount_eligible,
    amazonJpUrl: game.amazon_jp_url
  };
}

// Chamada quando o cliente clica em "Já paguei — confirmar pedido" na tela
// do Pix (um jogo por vez — ver PurchaseModal.tsx). Como não há gateway de
// pagamento, isso é uma declaração do próprio cliente, não uma confirmação
// automática de que o Pix caiu na conta — exatamente como já era antes,
// só que agora fica registrado com e-mail e é avisado automaticamente
// (ver lib/notifications.ts) em vez de depender de abrir o WhatsApp.
//
// applyDiscount + accessToken: se o cliente escolheu usar um desconto de
// fidelidade (ver a etapa de desconto em StepPayment), confirmamos de novo
// aqui, no servidor, que o token é válido e que existe mesmo um crédito
// disponível pra essa conta — nunca confiamos só no que o navegador falou
// que "tem desconto".
export async function confirmOrderAction(
  gameId: number | null,
  gameName: string,
  price: number,
  email: string,
  referralSource: string | null,
  applyDiscount: boolean,
  accessToken: string | null
): Promise<ConfirmOrderResult> {
  const trimmedEmail = email.trim();
  if (!isValidEmail(trimmedEmail)) {
    return { ok: false, error: 'Digite um e-mail válido.' };
  }

  // Cliente apertou "confirmar" de novo depois de uma falha de conexão em
  // que o primeiro envio já tinha registrado o pedido: não duplica.
  if (await findRecentDuplicateOrder(trimmedEmail, gameName, 'pix')) {
    return { ok: true };
  }

  const game = await snapshotGameForOrder(gameId);

  let finalPrice = price;
  let discountApplied = 0;
  let creditIdToMark: number | null = null;

  if (applyDiscount && game.discountEligible) {
    const verifiedEmail = await verifyAccessToken(accessToken);
    if (verifiedEmail && verifiedEmail.toLowerCase() === trimmedEmail.toLowerCase()) {
      const credit = await getAvailableDiscountCredit(verifiedEmail);
      if (credit) {
        discountApplied = Math.min(price, parseFloat(credit.amount));
        finalPrice = Math.max(0, price - discountApplied);
        creditIdToMark = credit.id;
      }
    }
  }

  let order;
  try {
    order = await createOrder({
      game_id: gameId,
      game_name: gameName,
      price: finalPrice,
      customer_email: trimmedEmail,
      referral_source: sanitizeReferralSource(referralSource),
      payment_method: 'pix',
      card_points_earned: game.points,
      card_image_url: game.imageUrl,
      discount_applied: discountApplied
    });
  } catch {
    return { ok: false, error: 'Não foi possível registrar seu pedido agora. Tente novamente em instantes.' };
  }

  if (creditIdToMark) {
    await markDiscountCreditUsed(creditIdToMark, order.id).catch(() => {});
  }

  const whatsapp = await readDeliveryWhatsApp();
  await attachWhatsApp([order.id], whatsapp);

  // O pedido já está salvo no banco nesse ponto — se a notificação falhar
  // (e-mail fora do ar, CallMeBot indisponível etc.), o pedido continua
  // valendo e visível em /admin > Pedidos, então não há por que travar a
  // tela do cliente esperando ou tratando erro aqui.
  after(() => notifyNewOrder({
    items: [{ gameName, price: finalPrice, amazonJpUrl: game.amazonJpUrl }],
    total: finalPrice,
    customerEmail: trimmedEmail,
    customerWhatsApp: whatsapp
  }));

  return { ok: true };
}

// Mesma ideia de confirmOrderAction, só que pra quando o cliente compra
// vários jogos de uma vez pela lista de desejos (ver BulkPurchaseModal.tsx)
// — um registro de pedido por jogo (assim cada um aparece separado em
// "📋 Pedidos" no admin), mas um único aviso cobrindo a lista inteira.
// Por enquanto essa compra em lote não aceita desconto de fidelidade — como
// cada jogo pode ou não ser elegível, aplicar um desconto só numa parte do
// carrinho complicaria bastante a conta; fica pra uma próxima versão.
export async function confirmBulkOrderAction(
  items: { id: number | null; name: string; price: number }[],
  total: number,
  email: string,
  referralSource: string | null
): Promise<ConfirmOrderResult> {
  const trimmedEmail = email.trim();
  if (!isValidEmail(trimmedEmail)) {
    return { ok: false, error: 'Digite um e-mail válido.' };
  }
  const sanitizedReferralSource = sanitizeReferralSource(referralSource);

  // Reenvio depois de uma falha de conexão: só registra os jogos que ainda
  // não entraram; se todos já entraram, não faz nada (nem avisa de novo).
  const alreadyRegistered = await Promise.all(
    items.map((it) => findRecentDuplicateOrder(trimmedEmail, it.name, 'pix'))
  );
  const pendingItems = items.filter((_, index) => !alreadyRegistered[index]);
  if (pendingItems.length === 0) return { ok: true };

  const amazonJpUrls: (string | null)[] = [];
  let createdOrders;
  try {
    createdOrders = await Promise.all(
      pendingItems.map(async (it, index) => {
        const game = await snapshotGameForOrder(it.id);
        amazonJpUrls[index] = game.amazonJpUrl;
        return createOrder({
          game_id: it.id,
          game_name: it.name,
          price: it.price,
          customer_email: trimmedEmail,
          referral_source: sanitizedReferralSource,
          payment_method: 'pix',
          card_points_earned: game.points,
          card_image_url: game.imageUrl,
          discount_applied: 0
        });
      })
    );
  } catch {
    return { ok: false, error: 'Não foi possível registrar seu pedido agora. Tente novamente em instantes.' };
  }

  const whatsapp = await readDeliveryWhatsApp();
  await attachWhatsApp(createdOrders.map((o) => o.id), whatsapp);

  after(() => notifyNewOrder({
    items: pendingItems.map((it, index) => ({ gameName: it.name, price: it.price, amazonJpUrl: amazonJpUrls[index] ?? null })),
    total: pendingItems.reduce((sum, it) => sum + it.price, 0),
    customerEmail: trimmedEmail,
    customerWhatsApp: whatsapp
  }));

  return { ok: true };
}

// Chamada quando o cliente clica em "Continuar pro pagamento" no caminho de
// crédito parcelado, um instante antes do link externo abrir (ver
// StepCreditPayment em PurchaseModal.tsx). O pagamento em si continua
// acontecendo inteiramente fora do site, no link que você configurou — mas
// agora esse caminho passa pela mesma etapa de e-mail/conta que o Pix (ver
// StepChecklistAndEmail), então também dá pra registrar o pedido com e-mail
// e premiar o card colecionável, igual já acontecia só no Pix. Os pontos
// entram como pendentes (mesma lógica do Pix) até você confirmar o
// pagamento manualmente em "🎖️ Clientes".
export async function confirmCreditOrderAction(
  gameId: number | null,
  gameName: string,
  price: number,
  email: string,
  referralSource: string | null
): Promise<ConfirmOrderResult> {
  const trimmedEmail = email.trim();
  if (!isValidEmail(trimmedEmail)) {
    return { ok: false, error: 'Digite um e-mail válido.' };
  }

  if (await findRecentDuplicateOrder(trimmedEmail, gameName, 'credito')) {
    return { ok: true };
  }

  const game = await snapshotGameForOrder(gameId);

  let order;
  try {
    order = await createOrder({
      game_id: gameId,
      game_name: gameName,
      price,
      customer_email: trimmedEmail,
      referral_source: sanitizeReferralSource(referralSource),
      payment_method: 'credito',
      card_points_earned: game.points,
      card_image_url: game.imageUrl,
      // Desconto de fidelidade não se aplica aqui: o pagamento é feito
      // inteiramente fora do site, então não tem como ajustar o valor
      // cobrado no link externo a partir daqui.
      discount_applied: 0
    });
  } catch {
    return { ok: false, error: 'Não foi possível registrar seu pedido agora. Tente novamente em instantes.' };
  }

  const whatsapp = await readDeliveryWhatsApp();
  await attachWhatsApp([order.id], whatsapp);

  after(() => notifyNewOrder({
    items: [{ gameName, price, amazonJpUrl: game.amazonJpUrl }],
    total: price,
    customerEmail: trimmedEmail,
    customerWhatsApp: whatsapp,
    confirmCustomer: false
  }));

  return { ok: true };
}
