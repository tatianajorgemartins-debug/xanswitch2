'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Bloco, DadosPagina } from '@/lib/cincoAnos';
import Ampliada, { type FotoAberta } from './Ampliada';
import Carta from './Carta';
import Quiz from './Quiz';
import Raspadinha from './Raspadinha';
import Roleta from './Roleta';
import { criarFundo } from './fundo';
import { estourar, menosMovimento } from './movimento';
import { ouvirSensor } from './sensor';

// A linha do tempo: o fio vermelho desce puxado pela rolagem, passa por cada
// polaroid (que cai e balança quando ele chega) e termina num coração. Atrás
// fica a foto do momento, desfocada e roxa; na carta, o dia 1º amanhece.
// Quase tudo anda em velocidades diferentes, em camadas, pra dar profundidade.

const CINCO =
  'M222 34C186 22 142 24 100 36C96 78 92 112 86 150C124 118 224 122 226 214C228 300 126 330 72 276C44 246 66 216 92 236C124 262 74 330 104 372C134 426 200 438 264 438';
const CORACAO =
  'M150 0C150 34 150 44 150 62C128 18 52 22 52 88C52 146 116 176 150 214C184 176 248 146 248 88C248 22 172 18 150 62';

const CEU: [number, number[]][] = [
  [0, [30, 11, 54]],
  [0.35, [61, 28, 102]],
  [0.62, [102, 58, 156]],
  [0.76, [134, 90, 188]],
  [0.86, [196, 165, 235]],
  [1, [243, 233, 252]]
];

function corDoCeu(p: number): string {
  for (let i = 1; i < CEU.length; i++) {
    const [b, cb] = CEU[i];
    const [a, ca] = CEU[i - 1];
    if (p <= b) {
      const t = (p - a) / (b - a);
      return `rgb(${ca.map((v, k) => Math.round(v + (cb[k] - v) * t)).join(',')})`;
    }
  }
  return 'rgb(243,233,252)';
}

type Ponto = { x: number; y: number };
type Trecho = { camadas: SVGPathElement[]; tabela: { y: number; f: number }[]; ultimo: number };
type Pendulo = { caixa: HTMLElement; papel: HTMLElement; topo: number; base: number; ang: number; vel: number; chegou: boolean; perto?: boolean; altura: number; img: HTMLElement | null; foto: number };

const cubica = (a: number, b: number, c: number, d: number, t: number) => {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
};

const LADOS = ['esq', 'dir', 'esq', 'centro', 'dir'] as const;
const VOLTAS = [[-8, 5], [7, -4], [-3, -8], [4, 7]];
// Corações desfocados que passam na frente de tudo: [lado em %, altura em %, tamanho, velocidade].
const FRENTE = [[-8, 20, 62, 0.62], [96, 48, 46, 0.42], [-5, 82, 38, 0.3], [94, 112, 74, 0.72], [-8, 140, 52, 0.5]];
const GIROS = [-3.6, 2.8, 2.2, -2.4, 4, -1.8, 3.2];

export default function Linha({ dados }: { dados: DadosPagina }) {
  const raiz = useRef<HTMLElement>(null);
  const camadaFio = useRef<HTMLDivElement>(null);
  const caixaFundo = useRef<HTMLDivElement>(null);
  const [aberta, setAberta] = useState<{ indice: number; origem: HTMLElement } | null>(null);

  const fotos = useMemo<FotoAberta[]>(
    () => dados.blocos.filter((b): b is Extract<Bloco, { tipo: 'foto' }> => b.tipo === 'foto'),
    [dados.blocos]
  );
  const temCarta = Boolean(dados.carta.texto.trim() || dados.carta.titulo.trim());

  useEffect(() => {
    const r = raiz.current;
    const camada = camadaFio.current;
    if (!r || !camada) return;
    const parado = menosMovimento();
    const NS = 'http://www.w3.org/2000/svg';
    const ceu = r.querySelector<HTMLElement>('.nos-ceu')!;
    const estrelas = r.querySelector<HTMLElement>('.nos-estrelas')!;
    const planos = [...estrelas.children] as HTMLElement[];
    const voltas = [...r.querySelectorAll<SVGPathElement>('.nos-cinco-voltas path')];
    const tituloCapa = r.querySelector<HTMLElement>('.nos-capa-desliza')!;
    const frente = [...r.querySelectorAll<HTMLElement>('.nos-frente svg')];
    const inclinados = [...r.querySelectorAll<HTMLElement>('.nos-inclina')];
    const prof = parado ? 0 : dados.fundo.paralaxe / 100;
    const caixaF = caixaFundo.current;
    const fundo = dados.fundo.foto && caixaF ? criarFundo(caixaF, dados.fundo) : null;
    const sol = r.querySelector<HTMLElement>('.nos-sol')!;
    const fim = r.querySelector<HTMLElement>('.nos-fim')!;

    let trechos: Trecho[] = [];
    let pendulos: Pendulo[] = [];
    let cartoes: { el: HTMLElement; meio: number }[] = [];
    let yLuz = 1;
    let nos: { el: HTMLElement; y: number; chegou: boolean }[] = [];
    let textos: { el: HTMLElement; palavras: HTMLElement[]; partes: HTMLElement[]; topo: number; altura: number; feitas: number }[] = [];
    let alturaTela = window.innerHeight;
    let alturaTotal = 1;
    let fimY = 0;
    let fimFeito = false;
    let quadro = 0;
    let vivo = true;
    let ultimoScroll = window.scrollY;
    let ponta = -1e6;
    let claro: boolean | null = null;
    // Inclinação do celular: `alvo` é o que o sensor diz, `inc` persegue com calma.
    const alvoInc = { x: 0, y: 0 };
    const inc = { x: 0, y: 0 };

    function medir() {
      if (!r || !camada) return;
      const caixa = r.getBoundingClientRect();
      const L = caixa.width;
      alturaTela = window.innerHeight;
      alturaTotal = Math.max(1, r.offsetHeight - alturaTela);
      const jaChegou = new Set(nos.filter((n) => n.chegou).map((n) => n.el));

      const pontos: (Ponto & { el: HTMLElement; lado: string })[] = [...r.querySelectorAll<HTMLElement>('[data-no]')].map((el) => {
        const b = el.getBoundingClientRect();
        return { el, x: b.left - caixa.left + b.width / 2, y: b.top - caixa.top + b.height / 2, lado: el.dataset.no ?? '' };
      });
      nos = pontos.map((p) => ({ el: p.el, y: p.y, chegou: jaChegou.has(p.el) }));

      camada.textContent = '';
      trechos = [];
      for (let i = 0; i < pontos.length - 1; i++) {
        const a = pontos[i];
        const b = pontos[i + 1];
        const dy = b.y - a.y;
        // A folga do fio vai pro lado livre da foto, pra ele aparecer.
        let c1: Ponto;
        let c2: Ponto;
        if (a.lado === 'capa') {
          // Sai do 5 e contorna o título pela direita.
          c1 = { x: L * 1.04, y: a.y };
          c2 = { x: L * 0.95, y: b.y - dy * 0.3 };
        } else if (a.lado === 'margem' && b.lado === 'margem') {
          c1 = { x: a.x + 10, y: a.y + dy * 0.33 };
          c2 = { x: b.x - 10, y: b.y - dy * 0.33 };
        } else {
          const folga = a.lado === 'esq' ? L * 1.16 : a.lado === 'dir' ? -L * 0.16 : i % 2 ? L * 1.12 : -L * 0.12;
          const saida = a.lado === 'margem' || a.lado === 'solto' ? a.x : folga;
          c1 = { x: saida, y: a.y + dy * (saida === a.x ? 0.5 : 0.42) };
          c2 = { x: b.x + (b.x < L / 2 ? -34 : 34), y: b.y - Math.min(130, dy * 0.4) };
        }
        const tabela: Trecho['tabela'] = [{ y: a.y, f: 0 }];
        let total = 0;
        let px = a.x;
        let py = a.y;
        let maisBaixo = a.y;
        for (let k = 1; k <= 24; k++) {
          const x = cubica(a.x, c1.x, c2.x, b.x, k / 24);
          const y = cubica(a.y, c1.y, c2.y, b.y, k / 24);
          total += Math.hypot(x - px, y - py);
          px = x;
          py = y;
          maisBaixo = Math.max(maisBaixo, y);
          tabela.push({ y: maisBaixo, f: total });
        }
        tabela.forEach((t) => (t.f /= total || 1));

        const svg = document.createElementNS(NS, 'svg');
        svg.style.cssText = `top:${a.y}px;height:${Math.max(1, dy)}px`;
        const d = `M${a.x} 0C${c1.x} ${c1.y - a.y} ${c2.x} ${c2.y - a.y} ${b.x} ${dy}`;
        const camadas = ['nos-fio-sombra', 'nos-fio-luz'].map((classe) => {
          const p = document.createElementNS(NS, 'path');
          p.setAttribute('d', d);
          p.setAttribute('pathLength', '1');
          p.setAttribute('class', classe);
          svg.appendChild(p);
          return p;
        });
        camada.appendChild(svg);
        trechos.push({ camadas, tabela, ultimo: -1 });
      }

      const antigos = new Map(pendulos.map((p) => [p.caixa, p]));
      pendulos = [...r.querySelectorAll<HTMLElement>('.nos-pendura')].map((el, i) => {
        const b = el.getBoundingClientRect();
        const velho = antigos.get(el);
        const base = GIROS[i % GIROS.length];
        return {
          caixa: el,
          papel: el.querySelector<HTMLElement>('.nos-balanco')!,
          topo: b.top - caixa.top,
          altura: b.height,
          img: el.querySelector<HTMLElement>('.nos-janela img'),
          foto: i,
          base,
          ang: velho?.ang ?? base,
          vel: velho?.vel ?? 0,
          chegou: velho?.chegou ?? false
        };
      });
      textos = [...r.querySelectorAll<HTMLElement>('.nos-texto')].map((el) => {
        const b = el.getBoundingClientRect();
        return { el, palavras: [...el.querySelectorAll<HTMLElement>('[data-p]')], partes: [...el.querySelectorAll<HTMLElement>('h2, p')], topo: b.top - caixa.top, altura: b.height, feitas: -1 };
      });
      fimY = fim.getBoundingClientRect().top - caixa.top;
      cartoes = inclinados.map((el) => {
        const b = el.parentElement!.getBoundingClientRect();
        return { el, meio: b.top - caixa.top + b.height / 2 };
      });
      // O dia começa a clarear quando a última lembrança está saindo da tela.
      const depois = r.querySelector<HTMLElement>('.nos-cartao-carta') ?? fim;
      const inicioFim = depois.getBoundingClientRect().top - caixa.top;
      yLuz = Math.max(1, Math.min(alturaTotal * 0.97, inicioFim - alturaTela * 0.62));
      acordar();
    }

    function desenhar() {
      quadro = 0;
      if (!vivo || !r) return;
      const y = window.scrollY;
      const dv = y - ultimoScroll;
      ultimoScroll = y;
      let mexeu = Math.abs(dv) > 0.1;
      if (Math.abs(alvoInc.x - inc.x) + Math.abs(alvoInc.y - inc.y) > 0.002) {
        inc.x += (alvoInc.x - inc.x) * 0.1;
        inc.y += (alvoInc.y - inc.y) * 0.1;
        mexeu = true;
      }
      const ix = inc.x * prof;
      const iy = inc.y * prof;

      // Céu
      const fracao = Math.min(1, Math.max(0, y / alturaTotal));
      const p = y < yLuz ? 0.76 * Math.max(0, y / yLuz) : 0.76 + 0.24 * Math.min(1, (y - yLuz) / Math.max(1, alturaTotal - yLuz));
      ceu.style.backgroundColor = corDoCeu(p);
      estrelas.style.opacity = String(Math.max(0, 1 - p / 0.7));

      // Paralax: quanto mais longe, mais devagar.
      if (prof) {
        planos.forEach((el, i) => {
          const ladrilho = [430, 370, 310][i];
          const f = [8, 18, 34][i];
          el.style.transform = `translate3d(${(-ix * Math.min(f, 28)).toFixed(1)}px, ${(-((y * [0.05, 0.13, 0.26][i] * prof) % ladrilho) - (iy + prof) * f * 0.5).toFixed(1)}px, 0)`;
        });
        if (y < alturaTela * 1.2) {
          voltas.forEach((v, i) => v.setAttribute('transform', `translate(${VOLTAS[i][0] + ix * [12, -9, 20, 7][i]} ${VOLTAS[i][1] + y * [0.1, -0.05, 0.17, 0.05][i] * prof + iy * [8, -6, 14, 5][i]})`));
          tituloCapa.style.transform = `translate3d(${(ix * 14).toFixed(1)}px, ${(y * 0.22 * prof + iy * 9).toFixed(1)}px, 0)`;
        }
        const volta = alturaTela * 1.5;
        frente.forEach((el, i) => {
          const pos = (((FRENTE[i][1] / 100) * alturaTela - y * (1 + FRENTE[i][3] * prof)) % volta + volta) % volta;
          el.style.transform = `translate3d(${(ix * 60 * FRENTE[i][3]).toFixed(1)}px, ${pos - alturaTela * 0.25 + iy * 40 * FRENTE[i][3]}px, 0) rotate(${(y * 0.03 * (i % 2 ? 1 : -1)) % 360}deg)`;
        });
        for (const c of cartoes) {
          const pos = (c.meio - y) / alturaTela - 0.5;
          if (Math.abs(pos) < 1.2) c.el.style.transform = `perspective(1000px) rotateX(${(-pos * 9 * prof - iy * 5).toFixed(2)}deg) rotateY(${(ix * 9).toFixed(2)}deg)`;
        }
      }

      // Fundo: a foto mais perto do meio da tela.
      if (fundo && caixaF) {
        const meio = y + alturaTela / 2;
        let perto: Pendulo | null = null;
        let menor = Infinity;
        for (const s of pendulos) {
          const d = Math.abs(s.topo + s.altura / 2 - meio);
          if (d < menor) {
            menor = d;
            perto = s;
          }
        }
        const primeira = pendulos[0];
        if (perto && primeira && y + alturaTela * 0.55 > primeira.topo) fundo.mostrar(perto.foto, fotos[perto.foto].foto.mini);
        const entrada = primeira ? (y + alturaTela * 0.75 - primeira.topo) / (alturaTela * 0.3) : 0;
        caixaF.style.opacity = String(Math.max(0, Math.min(1, entrada, 1 - (p - 0.76) / 0.045)));
        for (const c of fundo.camadas()) {
          const s = pendulos[c.indice];
          const pos = s ? Math.max(-1.3, Math.min(1.3, (s.topo + s.altura / 2 - meio) / alturaTela)) : 0;
          c.el.style.transform = `translate3d(${(-ix * 34).toFixed(1)}px, calc(${(pos * 9 * prof).toFixed(2)}vh - ${(iy * 24).toFixed(1)}px), 0) scale(${1 + Math.abs(pos) * 0.06 * prof})`;
        }
      }
      sol.style.transform = `translate3d(calc(-50% - ${(ix * 22).toFixed(1)}px), ${(1 - Math.max(0, (p - 0.78) / 0.22)) * 70}vh, 0)`;
      const agoraClaro = p > 0.805;
      if (agoraClaro !== claro) {
        claro = agoraClaro;
        r.classList.toggle('is-claro', agoraClaro);
      }

      // Fio: a ponta persegue a rolagem com um pouco de atraso. Dá também
      // pra chegar no fim da página, quando não há mais o que rolar.
      const alvo = fracao >= 0.995 ? 1e7 : y + alturaTela * 0.8;
      if (parado || alvo > 1e6) ponta = parado ? 1e7 : Math.max(ponta, y + alturaTela) + 14;
      else if (ponta < -1e5) ponta = 0;
      else {
        const falta = alvo - ponta;
        ponta += falta * 0.13;
        if (Math.abs(falta) > 0.6) mexeu = true;
      }
      for (const t of trechos) {
        const tab = t.tabela;
        let f = 0;
        if (ponta >= tab[tab.length - 1].y) f = 1;
        else if (ponta > tab[0].y) {
          let k = 1;
          while (tab[k].y < ponta) k++;
          const a = tab[k - 1];
          const b = tab[k];
          f = a.f + (b.f - a.f) * (b.y === a.y ? 1 : (ponta - a.y) / (b.y - a.y));
        }
        if (Math.abs(f - t.ultimo) > 0.0008 || (f !== t.ultimo && (f === 0 || f === 1))) {
          t.ultimo = f;
          for (const c of t.camadas) {
            c.style.strokeDashoffset = String(1 - f);
            c.style.visibility = f === 0 ? 'hidden' : 'visible';
          }
        }
      }
      for (const n of nos) {
        if (!n.chegou && ponta >= n.y - 2) {
          n.chegou = true;
          n.el.closest('[data-chega]')?.classList.add('chegou');
        }
      }

      // Polaroids: cada uma é um pêndulo preso no laço, empurrado pela rolagem.
      for (const s of pendulos) {
        if (!s.chegou && s.caixa.classList.contains('chegou')) {
          s.chegou = true;
          s.ang = s.base + (s.base > 0 ? -15 : 15);
          s.vel = 0;
        }
        const visivel = s.topo < y + alturaTela + 120 && s.topo > y - alturaTela;
        if (s.perto !== visivel) {
          // Só as fotos perto da tela ocupam memória de vídeo do celular.
          s.perto = visivel;
          s.papel.style.willChange = visivel ? 'transform' : '';
        }
        if (!visivel || parado) continue;
        s.vel += Math.max(-1.1, Math.min(1.1, dv * 0.012)) * (s.base > 0 ? 1 : -1);
        s.vel += (s.base - s.ang) * 0.016;
        s.vel *= 0.955;
        s.ang += s.vel;
        if (Math.abs(s.vel) > 0.004 || Math.abs(s.base - s.ang) > 0.02) mexeu = true;
        const pos = (s.topo + s.altura / 2 - y) / alturaTela - 0.5;
        const tomba = prof ? `perspective(900px) rotateX(${(-pos * 13 * prof - iy * 11).toFixed(2)}deg) rotateY(${(ix * 17).toFixed(2)}deg) ` : '';
        s.papel.style.transform = `${tomba}rotate(${s.ang.toFixed(3)}deg)`;
        // A foto desliza dentro da moldura, como numa janela.
        if (s.img && prof) s.img.style.transform = `translate3d(${(-ix * 6).toFixed(2)}%, ${(Math.max(-1, Math.min(1, pos)) * -8 * prof).toFixed(2)}%, 0) scale(${1 + 0.17 * prof})`;
      }

      // Textos: as palavras acendem conforme ela rola.
      for (const t of textos) {
        const pos = (t.topo + t.altura / 2 - y) / alturaTela - 0.5;
        if (prof && Math.abs(pos) < 1.2) t.partes.forEach((el, i) => (el.style.transform = `translate3d(${(ix * (9 + i * 5)).toFixed(1)}px, ${(pos * (38 + i * 10) * prof).toFixed(1)}px, 0)`));
        const n = parado || fracao >= 0.995
          ? t.palavras.length
          : Math.ceil(t.palavras.length * Math.min(1, Math.max(0, (y + alturaTela * 0.84 - t.topo) / (t.altura + alturaTela * 0.22))));
        if (n !== t.feitas) {
          t.palavras.forEach((w, i) => w.classList.toggle('acesa', i < n));
          t.feitas = n;
        }
      }

      if (!fimFeito && (y + alturaTela * 0.62 > fimY || fracao >= 0.995)) {
        fimFeito = true;
        fim.classList.add('chegou');
        setTimeout(() => {
          if (!vivo) return;
          const b = fim.getBoundingClientRect();
          estourar(window.innerWidth / 2, Math.min(window.innerHeight - 60, b.top + 110), 70);
        }, 2300);
      }
      if (mexeu) acordar();
    }

    function acordar() {
      if (!quadro && vivo) quadro = requestAnimationFrame(desenhar);
    }

    const soltarSensor =
      prof && dados.fundo.sensor
        ? ouvirSensor((x, y) => {
            alvoInc.x = x;
            alvoInc.y = y;
            acordar();
          })
        : null;

    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(r);
    window.addEventListener('scroll', acordar, { passive: true });
    window.addEventListener('resize', medir);
    document.fonts?.ready.then(() => vivo && medir());
    return () => {
      vivo = false;
      cancelAnimationFrame(quadro);
      fundo?.fim();
      soltarSensor?.();
      ro.disconnect();
      window.removeEventListener('scroll', acordar);
      window.removeEventListener('resize', medir);
    };
  }, [dados, fotos]);

  const fechar = useCallback(() => setAberta(null), []);
  const nomes = [dados.paraQuem.trim(), dados.deQuem.trim()].filter(Boolean).join(' e ');
  let nFoto = -1;

  return (
    <main className="nos-linha" ref={raiz}>
      <div className="nos-ceu" aria-hidden="true">
        <div className="nos-fundo" ref={caixaFundo} />
        <div className="nos-estrelas">
          <i /><i /><i />
        </div>
        <div className="nos-sol" />
      </div>
      <div className="nos-fio" ref={camadaFio} aria-hidden="true" />

      <header className="nos-capa">
        <div className="nos-cinco" aria-hidden="true">
          <svg viewBox="0 0 300 450">
          <g className="nos-cinco-voltas">
            {VOLTAS.map(([x, y], i) => (
              <path key={i} d={CINCO.slice(0, CINCO.indexOf('C44 246'))} pathLength={1} transform={`translate(${x} ${y})`} style={{ animationDelay: `${0.5 + i * 0.16}s` }} />
            ))}
          </g>
          <path className="nos-cinco-principal" d={CINCO} pathLength={1} />
          </svg>
          <i data-no="capa" className="nos-capa-no" />
        </div>
        <div className="nos-capa-texto">
          <div className="nos-capa-desliza">
            <h1>{dados.titulo.trim() || 'Cinco anos de nós dois'}</h1>
            {nomes && <p>{nomes}</p>}
            {dados.aviso.trim() && <p className="nos-aviso">{dados.aviso}</p>}
          </div>
        </div>
      </header>

      {dados.blocos.map((b, i) => {
        if (b.tipo === 'foto') {
          nFoto++;
          const indice = nFoto;
          const lado = LADOS[indice % LADOS.length];
          const proporcao = Math.min(1.25, Math.max(0.8, b.foto.w / b.foto.h));
          return (
            <section key={b.id} className={`nos-bloco nos-pendura lado-${lado}`} data-chega="">
              <i data-no={lado} className="nos-pino" />
              <div className="nos-balanco">
                <button
                  type="button"
                  className="nos-polaroid"
                  aria-label={`Ampliar foto${b.legenda ? `: ${b.legenda}` : ''}`}
                  onClick={(e) => setAberta({ indice, origem: e.currentTarget })}
                >
                  <span className="nos-janela" style={{ paddingTop: `${100 / proporcao}%` }}>
                    <img
                      src={b.foto.mini}
                      alt={b.legenda || 'Foto de nós dois'}
                      loading={indice < 2 ? 'eager' : 'lazy'}
                      decoding="async"
                      style={{ objectPosition: `50% ${b.foco === 'topo' ? 0 : b.foco === 'base' ? 100 : 50}%` }}
                    />
                  </span>
                  <span className="nos-legenda">{b.legenda}</span>
                </button>
                <Laco />
              </div>
            </section>
          );
        }
        if (b.tipo === 'texto') {
          return (
            <section key={b.id} className="nos-bloco nos-texto" data-chega="">
              <i data-no="margem" className="nos-margem-topo" />
              {b.titulo.trim() && <h2><Palavras texto={b.titulo} /></h2>}
              {b.texto.trim() && <p><Palavras texto={b.texto} /></p>}
              <i data-no="margem" className="nos-margem-base" />
            </section>
          );
        }
        return (
          <section key={b.id} className="nos-bloco nos-cartao" data-chega="">
            <i data-no={i % 2 ? 'esq' : 'dir'} className="nos-pino" />
            <Laco />
            <div className="nos-inclina">
              <div className="nos-papel">
                {b.tipo === 'quiz' && <Quiz pergunta={b.pergunta} opcoes={b.opcoes.filter((o) => o.texto.trim())} />}
                {b.tipo === 'raspadinha' && <Raspadinha chamada={b.chamada} recado={b.recado} foto={b.foto} />}
                {b.tipo === 'roleta' && <Roleta titulo={b.titulo} opcoes={b.opcoes.filter((o) => o.trim())} />}
              </div>
            </div>
          </section>
        );
      })}

      {temCarta && (
        <section className="nos-bloco nos-cartao nos-cartao-carta" data-chega="">
          <i data-no="centro" className="nos-pino" />
          <Laco />
          <Carta {...dados.carta} />
        </section>
      )}

      <footer className="nos-fim">
        <i data-no="solto" className="nos-fim-no" />
        <div className="nos-coracao">
          <svg viewBox="0 0 300 230" role="img" aria-label="O fio vermelho termina num coração">
            <path d={CORACAO} pathLength={1} />
          </svg>
          <Laco />
        </div>
      </footer>

      {dados.fundo.paralaxe > 0 && (
        <div className="nos-frente" aria-hidden="true">
          {FRENTE.map(([x, , t], i) => (
            <svg key={i} viewBox="-12 -12 24 26" style={{ left: `${x}%`, width: t }}>
              <path d="M0 -3C-3 -9 -11 -7 -10 0C-9 6 -3 9 0 12C3 9 9 6 10 0C11 -7 3 -9 0 -3Z" />
            </svg>
          ))}
        </div>
      )}

      {aberta && <Ampliada fundo={dados.fundo} fotos={fotos} inicio={aberta.indice} origem={aberta.origem} aoFechar={fechar} />}
    </main>
  );
}

function Laco() {
  return (
    <svg className="nos-laco" viewBox="0 0 60 50" aria-hidden="true">
      <path d="M30 20C22 4 4 2 6 14C8 25 22 24 30 20C38 4 56 2 54 14C52 25 38 24 30 20" />
      <path d="M30 20C28 30 20 34 17 45M30 20C33 31 40 33 42 43" />
      <circle cx="30" cy="20" r="4.500" />
    </svg>
  );
}

// Cada palavra num span, pra acender com a rolagem; quebras de linha valem.
function Palavras({ texto }: { texto: string }) {
  return (
    <>
      {texto.split('\n').map((linha, i) => (
        <Fragment key={i}>
          {i > 0 && <br />}
          {linha.split(/\s+/).filter(Boolean).map((w, k) => (
            <Fragment key={k}>
              <span data-p="">{w}</span>{' '}
            </Fragment>
          ))}
        </Fragment>
      ))}
    </>
  );
}
