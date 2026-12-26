'use client';

import { useEffect, useRef, useState } from 'react';
import { centroDe, estourar, menosMovimento, vibrar } from './movimento';

const FATIAS = [
  { fundo: '#5b2a86', tinta: '#ffffff' },
  { fundo: '#e6d5f8', tinta: '#2a1140' },
  { fundo: '#7f4bb8', tinta: '#ffffff' },
  { fundo: '#c4a0ec', tinta: '#2a1140' }
];

// Quebra o nome em até duas linhas curtas pra caber na fatia.
function quebrar(s: string): string[] {
  const linhas = [''];
  for (const w of s.trim().split(/\s+/)) {
    const atual = linhas[linhas.length - 1];
    if (atual && (atual + ' ' + w).length > 13) linhas.push(w);
    else linhas[linhas.length - 1] = atual ? `${atual} ${w}` : w;
  }
  const duas = linhas.slice(0, 2).map((l) => (l.length > 15 ? `${l.slice(0, 14)}…` : l));
  if (linhas.length > 2 && !duas[1].endsWith('…')) duas[1] += '…';
  return duas;
}

export default function Roleta({ titulo, opcoes }: { titulo: string; opcoes: string[] }) {
  const n = opcoes.length;
  const passo = 360 / n;
  const roda = useRef<SVGGElement>(null);
  const seta = useRef<SVGSVGElement>(null);
  const angulo = useRef(0);
  const quadro = useRef(0);
  const [girando, setGirando] = useState(false);
  const [saiu, setSaiu] = useState<number | null>(null);

  useEffect(() => () => cancelAnimationFrame(quadro.current), []);

  function girar() {
    if (girando) return;
    const sorteada = crypto.getRandomValues(new Uint32Array(1))[0] % n;
    setSaiu(null);
    setGirando(true);
    // O ponteiro fica no topo; a fatia k ocupa de k*passo até (k+1)*passo.
    const dentro = passo * (0.18 + Math.random() * 0.64);
    const de = angulo.current;
    const destino = 360 - (sorteada * passo + dentro);
    const ate = de + 360 * 6 + ((((destino - de) % 360) + 360) % 360);
    const duracao = menosMovimento() ? 1 : 5200;
    const inicio = performance.now();
    let fatia = Math.floor(de / passo);
    const quadroAQuadro = (agora: number) => {
      const t = Math.min(1, (agora - inicio) / duracao);
      const a = de + (ate - de) * (1 - Math.pow(1 - t, 3.6));
      angulo.current = a;
      roda.current?.setAttribute('transform', `rotate(${a} 160 160)`);
      const f = Math.floor(a / passo);
      if (f !== fatia) {
        fatia = f;
        vibrar(4);
        seta.current?.animate([{ transform: 'rotate(-16deg)' }, { transform: 'none' }], { duration: 150, easing: 'ease-out' });
      }
      if (t < 1) quadro.current = requestAnimationFrame(quadroAQuadro);
      else {
        setGirando(false);
        setSaiu(sorteada);
        vibrar([30, 60, 60]);
        if (seta.current) estourar(...centroDe(seta.current), 46);
      }
    };
    quadro.current = requestAnimationFrame(quadroAQuadro);
  }

  const polar = (a: number, r: number) => {
    const rad = ((a - 90) * Math.PI) / 180;
    return `${(160 + r * Math.cos(rad)).toFixed(2)} ${(160 + r * Math.sin(rad)).toFixed(2)}`;
  };

  return (
    <div className="nos-roleta">
      <h2>{titulo.trim() || 'Qual vai ser o nosso próximo date?'}</h2>
      <div className="nos-roda">
        <svg viewBox="0 0 320 320" aria-hidden="true">
          <circle cx="160" cy="160" r="158" fill="#2a1140" />
          <g ref={roda}>
            {opcoes.map((o, i) => {
              // Número ímpar de fatias: a última não repete a cor da primeira.
              const cor = FATIAS[i === n - 1 && i % 4 === 0 && n > 1 ? 2 : i % 4];
              const linhas = quebrar(o);
              return (
                <g key={i}>
                  <path d={`M160 160L${polar(i * passo, 148)}A148 148 0 ${passo > 180 ? 1 : 0} 1 ${polar((i + 1) * passo, 148)}Z`} fill={cor.fundo} />
                  <g transform={`rotate(${(i + 0.5) * passo - 90} 160 160)`} fill={cor.tinta} fontSize={n > 7 ? 12.5 : 14.5} fontWeight="700" textAnchor="middle">
                    {linhas.map((l, k) => (
                      <text key={k} x="250" y={165 + (k - (linhas.length - 1) / 2) * 16}>
                        {l}
                      </text>
                    ))}
                  </g>
                </g>
              );
            })}
          </g>
          <circle cx="160" cy="160" r="26" fill="#2a1140" />
          <path d="M160 154C155 143 141 146 142 157C143 167 153 172 160 178C167 172 177 167 178 157C179 146 165 143 160 154Z" fill="#e5243b" />
        </svg>
        <svg ref={seta} className="nos-seta" viewBox="0 -4 34 48" aria-hidden="true">
          <path d="M17 43L4 17A14 14 0 1 1 30 17Z" fill="#e5243b" />
          <circle cx="17" cy="14" r="5" fill="#fff" />
        </svg>
      </div>
      <button type="button" className="nos-botao" onClick={girar} disabled={girando}>
        {girando ? 'Girando…' : saiu === null ? 'Girar' : 'Girar de novo'}
      </button>
      <p className="nos-saiu" role="status" key={saiu ?? 'nada'}>
        {saiu !== null && opcoes[saiu]}
      </p>
    </div>
  );
}
