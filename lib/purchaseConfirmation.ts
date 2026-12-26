// Confirmação automática pro CLIENTE, logo depois da compra: "obrigado, sua
// compra foi registrada e o código chega em alguns minutos". Sai junto com
// o aviso de novo pedido pra loja (notifyNewOrder em lib/notifications.ts).
//
// E-mail: pelo mesmo Resend da entrega do código (RESEND_API_KEY +
// STORE_FROM_EMAIL, domínio verificado). Sem essas variáveis, não envia
// (e não trava nada).
//
// Os textos ficam aqui, num lugar só. Este arquivo não lê nada do banco.

const SITE_URL = 'https://www.xanswitch.com.br';

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// "Zelda", "Zelda e Mario", "Zelda, Mario e Kirby"
function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
}

export type PurchaseConfirmationData = {
  gameNames: string[];
  // WhatsApp informado na compra: o código vai por lá; senão, por e-mail.
  viaWhatsApp: boolean;
};

export function buildConfirmationSubject(d: PurchaseConfirmationData): string {
  return d.gameNames.length === 1
    ? `Compra confirmada: ${d.gameNames[0]} 🎮`
    : `Compra confirmada: ${d.gameNames.length} jogos 🎮`;
}

function channelText(d: PurchaseConfirmationData): string {
  return d.viaWhatsApp ? 'pelo WhatsApp que você informou' : 'aqui neste e-mail';
}

export function buildConfirmationText(d: PurchaseConfirmationData): string {
  const plural = d.gameNames.length > 1;
  return [
    'Olá! 👋 Aqui é da XAN Switch.',
    '',
    `Obrigado pela compra de ${joinNames(d.gameNames)}! Sua compra já foi registrada.`,
    '',
    `Em alguns minutos você recebe ${plural ? 'os códigos dos jogos' : 'o código do jogo'} ${channelText(d)}, junto com o tutorial de como resgatar.`,
    '',
    'Qualquer dúvida, é só responder esta mensagem.',
    '',
    'Equipe XAN Switch'
  ].join('\n');
}

export function buildConfirmationHtml(d: PurchaseConfirmationData, whatsappUrl: string | null): string {
  const plural = d.gameNames.length > 1;
  const games = escapeHtml(joinNames(d.gameNames));
  const help = whatsappUrl
    ? `responder este e-mail ou chamar a gente no <a href="${escapeHtml(whatsappUrl)}" style="color:#7b3fe4">WhatsApp</a>`
    : 'responder este e-mail';
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
<body style="margin:0;padding:0;background:#f4f1fa;font-family:Arial,Helvetica,sans-serif;color:#1d1530">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1fa;padding:24px 12px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden">
        <tr><td style="background:#1a1033;padding:20px 24px;color:#ffffff;font-size:20px;font-weight:700">
          XAN Switch
        </td></tr>
        <tr><td style="padding:24px">
          <p style="margin:0 0 12px;font-size:16px">Olá! 👋</p>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.5">
            Obrigado pela compra de <strong>${games}</strong>! Sua compra já foi registrada. ✅
          </p>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px">
            <tr><td style="background:#f4f1fa;border-radius:12px;padding:14px 16px;font-size:14.5px;line-height:1.5">
              ⏳ Em alguns minutos você recebe ${plural ? 'os códigos dos jogos' : 'o código do jogo'} <strong>${channelText(d)}</strong>, junto com o tutorial de como resgatar.
            </td></tr>
          </table>
          <p style="margin:0 0 4px;font-size:14px;line-height:1.5">
            Qualquer dúvida, é só ${help}.
          </p>
          <p style="margin:16px 0 0;font-size:14px">Equipe XAN Switch<br/><a href="${SITE_URL}" style="color:#7b3fe4">xanswitch.com.br</a></p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export async function sendPurchaseConfirmationEmail(
  to: string,
  d: PurchaseConfirmationData,
  whatsappUrl: string | null
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.STORE_FROM_EMAIL;
  if (!apiKey || !from || !to) return;
  const replyTo = process.env.STORE_REPLY_TO_EMAIL || process.env.ORDER_NOTIFICATION_EMAIL;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    signal: AbortSignal.timeout(8000),
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from,
      to,
      ...(replyTo ? { reply_to: replyTo } : {}),
      subject: buildConfirmationSubject(d),
      html: buildConfirmationHtml(d, whatsappUrl),
      text: buildConfirmationText(d)
    })
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Resend respondeu ${res.status}: ${body}`);
  }
}
