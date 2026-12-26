// Avisa você (a dona da loja) sempre que um pedido é confirmado pelo cliente
// ("Já paguei — confirmar pedido"). Três canais, todos tentados:
//
//   Canal A — E-mail (Resend): o principal, sempre ativo. Veja no README a
//   seção "Notificação automática de novo pedido" pra saber onde configurar
//   a chave.
//
//   Canal B — WhatsApp (CallMeBot) e Canal C — Telegram: bônus opcionais.
//   Se as chaves não estiverem configuradas, ou se o envio falhar por
//   qualquer motivo, isso NUNCA deve travar o pedido do cliente — o e-mail
//   já é a garantia principal, e o pedido em si já foi salvo no banco antes
//   desta função ser chamada (ver app/orderActions.ts). Por isso os três
//   envios abaixo engolem os próprios erros e só registram um log no
//   servidor.

import { sendPurchaseConfirmationEmail } from './purchaseConfirmation';
import { buildWhatsAppContactLink } from './whatsapp';

type OrderNotification = {
  // amazonJpUrl: link do jogo na Amazon Japão (campo do admin), pra comprar
  // o código direto do aviso. Null quando o jogo ainda não tem link.
  items: { gameName: string; price: number; amazonJpUrl?: string | null }[];
  total: number;
  customerEmail: string;
  // WhatsApp que o cliente informou pra receber a chave (opcional, só
  // números com 55 na frente). Null = entrega por e-mail.
  customerWhatsApp?: string | null;
  // Manda também o "obrigado, sua compra foi registrada" pro cliente (ver
  // lib/purchaseConfirmation.ts). false no crédito parcelado por link
  // externo, em que o pedido é registrado antes de o cliente pagar.
  confirmCustomer?: boolean;
};

function deliveryLine(order: OrderNotification): string {
  return order.customerWhatsApp ? `WhatsApp (+${order.customerWhatsApp})` : 'E-mail';
}

// Tempo máximo de espera por cada serviço de aviso — se um deles ficar
// travado, desiste e segue pros outros em vez de esperar indefinidamente.
const NOTIFY_TIMEOUT_MS = 8000;

function formatPriceBR(price: number): string {
  return price.toFixed(2).replace('.', ',');
}

function buildSubject(items: OrderNotification['items']): string {
  return items.length === 1 ? `Novo pedido — ${items[0].gameName}` : `Novo pedido — ${items.length} jogos`;
}

function buildGamesList(items: OrderNotification['items']): string {
  return items.map((it) => `${it.gameName} (R$ ${formatPriceBR(it.price)})`).join(', ');
}

async function sendOrderEmail(order: OrderNotification): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const to = process.env.ORDER_NOTIFICATION_EMAIL;
  if (!apiKey || !to) {
    console.error(
      '[notifications] RESEND_API_KEY ou ORDER_NOTIFICATION_EMAIL não configurados — e-mail de novo pedido não enviado.'
    );
    return;
  }

  const horario = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const linhasJogos = order.items
    .map(
      (it) =>
        `<li>${it.gameName} — R$ ${formatPriceBR(it.price)}${
          it.amazonJpUrl ? ` — <a href="${it.amazonJpUrl}">Amazon Japão</a>` : ''
        }</li>`
    )
    .join('');

  // Chamado direto via fetch na API HTTP do Resend, sem precisar instalar o
  // pacote deles — é só uma requisição POST comum com a chave no header.
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: 'XAN Switch <onboarding@resend.dev>',
      to,
      subject: buildSubject(order.items),
      html: `
        <p><strong>Jogo(s):</strong></p>
        <ul>${linhasJogos}</ul>
        <p><strong>Total:</strong> R$ ${formatPriceBR(order.total)}</p>
        <p><strong>E-mail do cliente:</strong> ${order.customerEmail}</p>
        <p><strong>Entregar a chave por:</strong> ${deliveryLine(order)}</p>
        <p><strong>Horário:</strong> ${horario}</p>
      `
    })
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Resend respondeu ${res.status}: ${body}`);
  }
}

async function sendOrderWhatsApp(order: OrderNotification): Promise<void> {
  const apiKey = process.env.CALLMEBOT_API_KEY;
  const phone = process.env.WHATSAPP_NUMBER;
  // Bônus opcional — sem chave configurada, simplesmente não envia (não é
  // um erro, é uma escolha válida não usar esse canal).
  if (!apiKey || !phone) return;

  const text = `Novo pedido!\nJogo(s): ${buildGamesList(order.items)}\nTotal: R$ ${formatPriceBR(
    order.total
  )}\nE-mail: ${order.customerEmail}\nEntregar por: ${deliveryLine(order)}`;

  const url = `https://api.callmebot.com/whatsapp.php?phone=${phone}&text=${encodeURIComponent(text)}&apikey=${apiKey}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS) });
  if (!res.ok) {
    throw new Error(`CallMeBot respondeu ${res.status}`);
  }
}

async function sendOrderTelegram(order: OrderNotification): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  // Bônus opcional — sem token/chat id configurados, simplesmente não envia.
  if (!token || !chatId) return;

  // Um bloco por jogo, com o link da Amazon Japão logo embaixo (o Telegram
  // transforma o endereço em link clicável sozinho).
  const jogos = order.items
    .map(
      (it) =>
        `• ${it.gameName} — R$ ${formatPriceBR(it.price)}\n  🇯🇵 Amazon JP: ${
          it.amazonJpUrl || '(sem link cadastrado no admin)'
        }`
    )
    .join('\n\n');
  const text = `🎮 Novo pedido!\n\n${jogos}\n\nTotal: R$ ${formatPriceBR(order.total)}\nE-mail: ${order.customerEmail}\nEntregar por: ${deliveryLine(order)}`;

  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text })
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Telegram respondeu ${res.status}: ${body}`);
  }
}

// Mensagem avulsa pro seu Telegram (ex.: o resumo diário dos preços, ver
// lib/autoPricing.ts). Sem token/chat id configurados, não faz nada.
export async function sendTelegramMessage(text: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return;
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4000) })
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Telegram respondeu ${res.status}: ${body}`);
  }
}

// Chamada depois que o pedido já foi salvo no banco (ver
// confirmOrderAction / confirmBulkOrderAction em app/orderActions.ts).
// Nunca lança erro pra quem chamou — o pior cenário aceitável aqui é você
// não receber o aviso automático, e ainda assim conseguir ver o pedido na
// hora certa em /admin > Pedidos.
export async function notifyNewOrder(order: OrderNotification): Promise<void> {
  if (order.confirmCustomer !== false) {
    await sendPurchaseConfirmationEmail(
      order.customerEmail,
      { gameNames: order.items.map((it) => it.gameName), viaWhatsApp: Boolean(order.customerWhatsApp) },
      buildWhatsAppContactLink()
    ).catch((err) => {
      console.error('[notifications] Falha ao enviar a confirmação de compra pro cliente:', err);
    });
  }

  await sendOrderEmail(order).catch((err) => {
    console.error('[notifications] Falha ao enviar e-mail de novo pedido:', err);
  });

  await sendOrderWhatsApp(order).catch((err) => {
    console.error('[notifications] Falha ao enviar WhatsApp (CallMeBot) de novo pedido:', err);
  });

  await sendOrderTelegram(order).catch((err) => {
    console.error('[notifications] Falha ao enviar Telegram de novo pedido:', err);
  });
}
