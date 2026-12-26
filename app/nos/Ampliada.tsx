'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Bloco, Fundo } from '@/lib/cincoAnos';
import { criarFundo } from './fundo';
import { menosMovimento } from './movimento';
import { ouvirSensor } from './sensor';

export type FotoAberta = Extract<Bloco, { tipo: 'foto' }>;

// A polaroid sai do fio e vem pra frente, com a legenda grande. Dá pra
// passar pro lado com o dedo; toque fora, X ou "voltar" do celular fecham.
export default function Ampliada({
  fundo,
  fotos,
  inicio,
  origem,
  aoFechar
}: {
  fundo: Fundo;
  fotos: FotoAberta[];
  inicio: number;
  origem: HTMLElement;
  aoFechar: () => void;
}) {
  const [i, setI] = useState(inicio);
  const [sentido, setSentido] = useState(0);
  const [saindo, setSaindo] = useState(false);
  const caixa = useRef<HTMLDivElement>(null);
  const papel = useRef<HTMLDivElement>(null);
  const caixaFundo = useRef<HTMLDivElement>(null);
  const pintor = useRef<ReturnType<typeof criarFundo> | null>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const dedo = useRef<{ x: number; y: number } | null>(null);
  const arrastou = useRef(false);
  const saindoRef = useRef(false);

  const voo = useCallback(() => {
    const p = papel.current;
    if (!p) return null;
    const a = origem.getBoundingClientRect();
    const b = p.getBoundingClientRect();
    if (!b.width) return null;
    const escala = a.width / b.width;
    const dx = a.left + a.width / 2 - (b.left + b.width / 2);
    const dy = a.top + a.height / 2 - (b.top + b.height / 2);
    return `translate(${dx}px, ${dy}px) scale(${escala}) rotate(-3deg)`;
  }, [origem]);

  const sair = useCallback(() => {
    if (saindoRef.current) return;
    saindoRef.current = true;
    setSaindo(true);
    const p = papel.current;
    const destino = i === inicio && !menosMovimento() ? voo() : null;
    const anim = p?.animate(
      destino
        ? [{ transform: 'none' }, { transform: destino, opacity: 1, offset: 0.9 }, { transform: destino, opacity: 0 }]
        : [{ opacity: 1 }, { opacity: 0 }],
      { duration: destino ? 380 : 200, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' }
    );
    const fim = () => {
      aoFechar();
      origem.focus({ preventScroll: true });
    };
    if (anim) anim.onfinish = fim;
    else fim();
  }, [aoFechar, i, inicio, origem, voo]);
  const sairRef = useRef(sair);
  sairRef.current = sair;

  // Abertura, trava da rolagem e botão voltar do celular.
  useEffect(() => {
    const html = document.documentElement;
    const antes = html.style.overflow;
    html.style.overflow = 'hidden';
    botao.current?.focus({ preventScroll: true });
    const de = menosMovimento() ? null : voo();
    if (de) {
      papel.current?.animate([{ transform: de }, { transform: 'none' }], {
        duration: 620,
        easing: 'cubic-bezier(.2,.9,.25,1)'
      });
    }
    let voltou = false;
    try {
      window.history.pushState({ ...window.history.state, nosFoto: true }, '');
    } catch {}
    const aoVoltar = () => {
      voltou = true;
      sairRef.current();
    };
    // Só depois deste ciclo, pra não ouvir o próprio "voltar" do modo de
    // desenvolvimento, que monta tudo duas vezes.
    const t = setTimeout(() => window.addEventListener('popstate', aoVoltar), 60);
    return () => {
      clearTimeout(t);
      window.removeEventListener('popstate', aoVoltar);
      html.style.overflow = antes;
      if (!voltou && window.history.state?.nosFoto) window.history.back();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ir = useCallback(
    (d: number) => {
      const n = i + d;
      if (n < 0 || n >= fotos.length) return;
      setSentido(d);
      setI(n);
      caixa.current?.scrollTo(0, 0);
    },
    [fotos.length, i]
  );

  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') sair();
      else if (e.key === 'ArrowRight') ir(1);
      else if (e.key === 'ArrowLeft') ir(-1);
      else if (e.key === 'Tab') {
        const alvos = [...(caixa.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
        const k = alvos.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        alvos[(k + (e.shiftKey ? -1 : 1) + alvos.length) % alvos.length]?.focus();
      }
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [ir, sair]);

  // O fundo acompanha a foto aberta, também quando ela passa pro lado.
  useEffect(() => {
    if (!fundo.foto || !caixaFundo.current) return;
    const p = criarFundo(caixaFundo.current, fundo);
    pintor.current = p;
    return () => p.fim();
  }, [fundo]);
  useEffect(() => {
    pintor.current?.mostrar(i, fotos[i].foto.mini);
  }, [fotos, fundo, i]);

  // Inclinar o celular inclina a foto e move o fundo pro lado contrário.
  useEffect(() => {
    if (!fundo.sensor || !fundo.paralaxe || menosMovimento()) return;
    return ouvirSensor((x, y) => {
      const forca = fundo.paralaxe / 100;
      caixa.current?.style.setProperty('--ix', (x * forca).toFixed(3));
      caixa.current?.style.setProperty('--iy', (y * forca).toFixed(3));
    });
  }, [fundo]);

  const f = fotos[i];
  return (
    <div
      ref={caixa}
      className={`nos-ampliada${saindo ? ' is-saindo' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={f.legenda || 'Foto ampliada'}
      onClick={(e) => {
        if (arrastou.current) arrastou.current = false;
        else if (!(e.target as HTMLElement).closest('.nos-grande, button')) sair();
      }}
      onTouchStart={(e) => {
        arrastou.current = false;
        dedo.current = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
      }}
      onTouchEnd={(e) => {
        const d = dedo.current;
        dedo.current = null;
        if (!d) return;
        const dx = e.changedTouches[0].clientX - d.x;
        const dy = e.changedTouches[0].clientY - d.y;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          arrastou.current = true;
          ir(dx < 0 ? 1 : -1);
        }
      }}
    >
      <div className="nos-fundo" ref={caixaFundo} aria-hidden="true" />
      <div className="nos-inclina-foto">
        <div className="nos-grande" ref={papel}>
          {/* A largura sai das medidas da foto: assim a moldura já nasce do
              tamanho certo, antes da imagem grande terminar de carregar. */}
          <div
            key={f.id}
            className={sentido > 0 ? 'vem-dir' : sentido < 0 ? 'vem-esq' : ''}
            style={{ width: `min(calc(100vw - 60px), calc(64vh * ${(f.foto.w / f.foto.h).toFixed(4)}), 760px)` }}
          >
            <img
              src={f.foto.path}
              alt={f.legenda || 'Foto de nós dois'}
              width={f.foto.w}
              height={f.foto.h}
              style={{ backgroundImage: `url("${f.foto.mini}")` }}
            />
            <div className="nos-grande-texto">
              {f.legenda && <h2>{f.legenda}</h2>}
              {f.data && <p className="nos-grande-data">{f.data}</p>}
              {f.historia && <p>{f.historia}</p>}
            </div>
          </div>
        </div>
      </div>
      <nav aria-label="Fotos">
        <button type="button" onClick={() => ir(-1)} disabled={i === 0} aria-label="Foto anterior">
          <Seta />
        </button>
        <button type="button" ref={botao} onClick={sair}>
          Fechar
        </button>
        <button type="button" onClick={() => ir(1)} disabled={i === fotos.length - 1} aria-label="Próxima foto">
          <Seta vira />
        </button>
      </nav>
    </div>
  );
}

function Seta({ vira }: { vira?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2.200" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={vira ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="M15 5L8 12L15 19" />
    </svg>
  );
}
