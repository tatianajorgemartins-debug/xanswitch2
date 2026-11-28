import { NextResponse, type NextRequest } from 'next/server';
import { getAutoPriceSettings, runAutoPricing } from '@/lib/autoPricing';

// Chamado todo dia às 7h pela Vercel (veja "crons" em vercel.json): pega a
// cotação do iene de hoje e refaz a conta de cada jogo com o último preço em
// ienes salvo (a Amazon em si é conferida toda segunda pelo seu PC — ver
// lib/autoPricing.ts). Sobe o que ficou abaixo de custo + margem e avisa no
// Telegram se algo subiu. Não precisa do PC ligado.
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 });
  }
  try {
    const settings = await getAutoPriceSettings();
    if (!settings.enabled) return NextResponse.json({ skipped: 'Preço automático desligado no admin.' });
    const run = await runAutoPricing('cron');
    const raised = run.items.filter((i) => i.status === 'raised' && i.at === run.at);
    return NextResponse.json({
      rate: run.rate,
      source: run.rateSource,
      raised: raised.map((i) => `${i.name}: ${i.oldPrice} -> ${i.newPrice}`)
    });
  } catch (error) {
    console.error('[cron/cotacao]', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Falha.' }, { status: 500 });
  }
}
