// Peças de movimento usadas em toda a página.

export function menosMovimento(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function vibrar(padrao: number | number[]) {
  try {
    navigator.vibrate?.(padrao);
  } catch {}
}

const CORES = ['#e5243b', '#ff7d92', '#c9a7ec', '#8d5bc4', '#fff4e6'];

// Chuva curta de corações e pétalas a partir de um ponto da tela.
export function estourar(x: number, y: number, quantidade = 34) {
  if (menosMovimento()) return;
  const c = document.createElement('canvas');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const L = window.innerWidth;
  const A = window.innerHeight;
  c.width = L * dpr;
  c.height = A * dpr;
  c.className = 'nos-estouro';
  c.setAttribute('aria-hidden', 'true');
  (document.querySelector('.nos') ?? document.body).appendChild(c);
  const g = c.getContext('2d');
  if (!g) return c.remove();
  g.scale(dpr, dpr);

  const coracao = new Path2D('M0 -3 C-3 -9 -11 -7 -10 0 C-9 6 -3 9 0 12 C3 9 9 6 10 0 C11 -7 3 -9 0 -3Z');
  const petala = new Path2D('M0 -9 C7 -6 7 5 0 9 C-6 4 -6 -5 0 -9Z');
  const pecas = Array.from({ length: quantidade }, (_, i) => {
    const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.6;
    const v = 260 + Math.random() * 420;
    return {
      x, y,
      vx: Math.cos(ang) * v,
      vy: Math.sin(ang) * v,
      r: Math.random() * 6.28,
      vr: (Math.random() - 0.5) * 7,
      s: 0.55 + Math.random() * 0.85,
      cor: CORES[i % CORES.length],
      forma: i % 3 === 0 ? petala : coracao,
      vida: 1.5 + Math.random() * 0.9
    };
  });

  const inicio = performance.now();
  let antes = inicio;
  const passo = (agora: number) => {
    const dt = Math.min(0.04, (agora - antes) / 1000);
    antes = agora;
    const t = (agora - inicio) / 1000;
    g.clearRect(0, 0, L, A);
    let vivas = 0;
    for (const p of pecas) {
      const resta = p.vida - t;
      if (resta <= 0) continue;
      vivas++;
      p.vy += 620 * dt;
      p.vx *= 1 - 1.5 * dt;
      p.vy *= 1 - 1.1 * dt;
      p.x += (p.vx + Math.sin(t * 5 + p.r) * 26) * dt;
      p.y += p.vy * dt;
      p.r += p.vr * dt;
      g.save();
      g.globalAlpha = Math.min(1, resta * 2);
      g.translate(p.x, p.y);
      g.rotate(p.r);
      g.scale(p.s, p.s);
      g.fillStyle = p.cor;
      g.fill(p.forma);
      g.restore();
    }
    if (vivas) requestAnimationFrame(passo);
    else c.remove();
  };
  requestAnimationFrame(passo);
}

export function centroDe(el: Element): [number, number] {
  const r = el.getBoundingClientRect();
  return [r.left + r.width / 2, r.top + r.height / 2];
}
