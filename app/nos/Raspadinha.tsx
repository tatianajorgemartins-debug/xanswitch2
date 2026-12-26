'use client';

import { useEffect, useRef, useState } from 'react';
import type { Foto } from '@/lib/cincoAnos';
import { centroDe, estourar, vibrar } from './movimento';

const COLUNAS = 14;
const LINHAS = 14;

// Raspa com o dedo. Quando metade já saiu, o resto some sozinho.
export default function Raspadinha({ chamada, recado, foto }: { chamada: string; recado: string; foto: Foto | null }) {
  const tela = useRef<HTMLCanvasElement>(null);
  const [revelada, setRevelada] = useState(false);
  const feito = useRef(false);

  function revelar() {
    if (feito.current) return;
    feito.current = true;
    setRevelada(true);
    vibrar([20, 40, 40]);
    if (tela.current) estourar(...centroDe(tela.current), 44);
  }
  const revelarRef = useRef(revelar);
  revelarRef.current = revelar;

  useEffect(() => {
    const c = tela.current;
    const g = c?.getContext('2d');
    if (!c || !g) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const L = c.clientWidth;
    const A = c.clientHeight;
    c.width = L * dpr;
    c.height = A * dpr;
    g.scale(dpr, dpr);

    // A tinta: lilás metálico com corações em relevo.
    g.fillStyle = '#a98bd0';
    g.fillRect(0, 0, L, A);
    const coracao = new Path2D('M0 -3 C-3 -9 -11 -7 -10 0 C-9 6 -3 9 0 12 C3 9 9 6 10 0 C11 -7 3 -9 0 -3Z');
    for (let y = 10, l = 0; y < A + 20; y += 32, l++) {
      for (let x = l % 2 ? 26 : 8; x < L + 20; x += 38) {
        g.save();
        g.translate(x, y);
        g.rotate(((x * 7 + y * 3) % 60) / 100 - 0.3);
        g.fillStyle = l % 2 ? '#b99edd' : '#9b7bc5';
        g.fill(coracao);
        g.restore();
      }
    }
    for (let k = 0; k < L * 3; k++) {
      g.fillStyle = k % 2 ? 'rgba(255,255,255,.16)' : 'rgba(60,20,100,.13)';
      g.fillRect(Math.random() * L, Math.random() * A, 1.4, 1.4);
    }

    const casas = new Set<number>();
    let antes: { x: number; y: number } | null = null;
    const ponto = (e: PointerEvent) => {
      const b = c.getBoundingClientRect();
      return { x: ((e.clientX - b.left) / b.width) * L, y: ((e.clientY - b.top) / b.height) * A };
    };
    const raspar = (p: { x: number; y: number }) => {
      const de = antes ?? p;
      g.globalCompositeOperation = 'destination-out';
      g.lineWidth = 46;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(de.x, de.y);
      g.lineTo(p.x + 0.01, p.y);
      g.stroke();
      const passos = Math.ceil(Math.hypot(p.x - de.x, p.y - de.y) / 10) + 1;
      for (let k = 0; k <= passos; k++) {
        const x = de.x + ((p.x - de.x) * k) / passos;
        const y = de.y + ((p.y - de.y) * k) / passos;
        for (const [ox, oy] of [[0, 0], [-14, 0], [14, 0], [0, -14], [0, 14]]) {
          const cx = Math.floor(((x + ox) / L) * COLUNAS);
          const cy = Math.floor(((y + oy) / A) * LINHAS);
          if (cx >= 0 && cy >= 0 && cx < COLUNAS && cy < LINHAS) casas.add(cy * COLUNAS + cx);
        }
      }
      antes = p;
      if (casas.size > COLUNAS * LINHAS * 0.52) revelarRef.current();
    };
    const desce = (e: PointerEvent) => {
      c.setPointerCapture(e.pointerId);
      antes = null;
      raspar(ponto(e));
    };
    const move = (e: PointerEvent) => {
      if (antes) raspar(ponto(e));
    };
    const sobe = () => {
      antes = null;
    };
    c.addEventListener('pointerdown', desce);
    c.addEventListener('pointermove', move);
    c.addEventListener('pointerup', sobe);
    c.addEventListener('pointercancel', sobe);
    return () => {
      c.removeEventListener('pointerdown', desce);
      c.removeEventListener('pointermove', move);
      c.removeEventListener('pointerup', sobe);
      c.removeEventListener('pointercancel', sobe);
    };
  }, []);

  return (
    <div className={`nos-raspa${revelada ? ' is-revelada' : ''}`}>
      <h2>{chamada.trim() || 'Raspa aqui com o dedo'}</h2>
      <div className="nos-raspa-area" style={{ paddingTop: foto ? `${100 / Math.min(1.35, Math.max(0.8, foto.w / foto.h))}%` : '78%' }}>
        <div className="nos-raspa-premio" aria-hidden={!revelada}>
          {foto && <img src={foto.mini} alt="" />}
          {recado.trim() && <p className={foto ? 'sobre-foto' : ''}>{recado}</p>}
        </div>
        <canvas ref={tela} aria-hidden="true" />
      </div>
      {!revelada && (
        <button type="button" className="nos-discreto" onClick={revelar}>
          Revelar sem raspar
        </button>
      )}
    </div>
  );
}
