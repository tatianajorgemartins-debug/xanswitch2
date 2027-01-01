// Contador de visitas da loja. Cada visita nova vira uma linha na tabela
// "keepalive" do SUPABASE (a mesma do ping diário, já existe), e uma vez por
// dia a rotina app/api/cron/keepalive soma tudo no total que fica no Neon.
// Motivo: o Neon cobra por hora ligado e só desliga depois de 5 minutos sem
// consulta; gravar lá a cada visitante deixava o banco ligado o dia todo.
// Usa fetch direto (sem a biblioteca do Supabase) porque roda no proxy.ts.

// As linhas de antes disto eram só pings, não visitas.
const INICIO = '2027-01-01T00:00:00Z';

function pedir(consulta: string, init: RequestInit = {}): Promise<Response> {
  const chave = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  return fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/keepalive${consulta}`, {
    ...init,
    cache: 'no-store',
    headers: { apikey: chave, Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json', ...init.headers }
  });
}

// "content-range" vem como "0-24/25" ou "*/25": o total é o que vem depois da barra.
function total(r: Response): number {
  if (!r.ok) throw new Error(`Supabase respondeu ${r.status}`);
  return Number(r.headers.get('content-range')?.split('/')[1]) || 0;
}

export async function registrarVisita(): Promise<void> {
  const r = await pedir('', { method: 'POST', body: '{}', headers: { Prefer: 'return=minimal' } });
  if (!r.ok) console.error('[visitas] não gravou:', r.status);
}

// Visitas que ainda não foram somadas no total.
export async function contarVisitasNovas(): Promise<number> {
  return total(await pedir(`?select=id&pinged_at=gte.${INICIO}`, { method: 'HEAD', headers: { Prefer: 'count=exact' } }));
}

// Tira as visitas acumuladas do Supabase e devolve quantas eram.
export async function recolherVisitas(): Promise<number> {
  const ate = new Date().toISOString();
  return total(
    await pedir(`?pinged_at=gte.${INICIO}&pinged_at=lte.${ate}`, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal,count=exact' }
    })
  );
}
