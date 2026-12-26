'use client';

import { useEffect, useRef, useState } from 'react';
import { ouvirSensor, pedirSensor } from './sensor';
import { centroDe, estourar, menosMovimento, vibrar } from './movimento';

// O envelope amarrado com o fio vermelho. A senha solta o fio, o toque no
// lacre abre a carta, e a carta vem pra frente até virar a página.
export default function Abertura({
  paraQuem,
  dica,
  trancado,
  sensor,
  tentar,
  aoTocar,
  aoAbrir,
  aoTerminar
}: {
  paraQuem: string;
  dica: string;
  trancado: boolean;
  sensor: boolean;
  tentar: (senha: string) => Promise<string | null>;
  aoTocar: () => void;
  aoAbrir: () => void;
  aoTerminar: () => void;
}) {
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [conferindo, setConferindo] = useState(false);
  const [abrindo, setAbrindo] = useState(false);
  const porta = useRef<HTMLDivElement>(null);
  const envelope = useRef<HTMLDivElement>(null);
  const lacre = useRef<HTMLButtonElement>(null);
  const tocado = useRef(false);
  const tempos = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    const lista = tempos.current;
    return () => lista.forEach(clearTimeout);
  }, []);

  // Aqui não há rolagem: a profundidade vem do dedo (ou do mouse) e da
  // inclinação do aparelho, quando ele libera sem perguntar.
  useEffect(() => {
    const el = porta.current;
    if (!el || menosMovimento()) return;
    let q = 0;
    const alvo = { x: 0, y: 0 };
    const agora = { x: 0, y: 0 };
    const passo = () => {
      agora.x += (alvo.x - agora.x) * 0.08;
      agora.y += (alvo.y - agora.y) * 0.08;
      el.style.setProperty('--px', agora.x.toFixed(3));
      el.style.setProperty('--py', agora.y.toFixed(3));
      q = Math.abs(alvo.x - agora.x) + Math.abs(alvo.y - agora.y) > 0.004 ? requestAnimationFrame(passo) : 0;
    };
    const ir = (x: number, y: number) => {
      alvo.x = Math.max(-1, Math.min(1, x));
      alvo.y = Math.max(-1, Math.min(1, y));
      if (!q) q = requestAnimationFrame(passo);
    };
    const dedo = (e: PointerEvent) => ir((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
    window.addEventListener('pointermove', dedo);
    const soltarSensor = ouvirSensor(ir);
    return () => {
      cancelAnimationFrame(q);
      window.removeEventListener('pointermove', dedo);
      soltarSensor();
    };
  }, []);

  async function conferir(e: React.FormEvent) {
    e.preventDefault();
    if (!senha.trim() || conferindo) return;
    setConferindo(true);
    setErro(null);
    const problema = await tentar(senha);
    setConferindo(false);
    if (problema) {
      setErro(problema);
      vibrar([30, 40, 30]);
      if (!menosMovimento()) {
        envelope.current?.animate(
          [0, -9, 8, -6, 4, 0].map((x) => ({ transform: `translateX(${x}px) rotate(${x * 0.25}deg)` })),
          { duration: 420, easing: 'ease-out' }
        );
      }
      return;
    }
    (document.activeElement as HTMLElement | null)?.blur();
    vibrar(20);
  }

  async function abrir() {
    if (tocado.current || trancado) return;
    tocado.current = true;
    // Som e sensor têm que ser pedidos dentro do toque, senão o celular bloqueia.
    aoTocar();
    // No iPhone espera a resposta, pra a abertura não passar atrás da pergunta.
    if (sensor && !menosMovimento()) await pedirSensor();
    setAbrindo(true);
    vibrar([15, 60, 25]);
    if (lacre.current) estourar(...centroDe(lacre.current), 26);
    const rapido = menosMovimento();
    window.scrollTo(0, 0);
    tempos.current.push(setTimeout(aoAbrir, rapido ? 50 : 2150), setTimeout(aoTerminar, rapido ? 400 : 3100));
  }

  const nome = paraQuem.trim() || 'você';
  return (
    <div ref={porta} className={`nos-porta${abrindo ? ' is-abrindo' : ''}${trancado ? '' : ' is-solta'}`}>
      <div className="nos-porta-ceu" aria-hidden="true">
        <div className="nos-estrelas">
          <i /><i /><i />
        </div>
      </div>
      <div className="nos-envelope-caixa">
        <div className="nos-envelope" ref={envelope}>
          <div className="nos-env-fundo" />
          <div className="nos-env-carta">
            <span>Para {nome}</span>
          </div>
          <div className="nos-env-aba">
            <svg viewBox="0 0 300 130" preserveAspectRatio="none" aria-hidden="true">
              <path d="M0 0H300L162 122Q150 132 138 122Z" fill="#a67bd8" />
            </svg>
          </div>
          <svg className="nos-env-frente" viewBox="0 0 300 200" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 0L132 104Q150 117 168 104L300 0V200H0Z" fill="#b48ce2" />
            <path d="M0 200L128 98Q150 82 172 98L300 200Z" fill="#c4a0ec" />
          </svg>
          <svg className="nos-env-fio" viewBox="0 0 300 200" aria-hidden="true">
            <path pathLength={1} d="M-4 112C80 104 120 110 150 106C190 101 240 112 304 104" />
            <path pathLength={1} d="M146 -4C152 50 147 80 150 106C154 140 146 170 151 204" />
            <path pathLength={1} d="M-4 118C70 112 118 114 150 106C200 96 250 104 304 98" />
          </svg>
          <button type="button" ref={lacre} className="nos-lacre" onClick={abrir} disabled={trancado || abrindo} aria-label="Abrir a carta">
            <svg viewBox="0 0 100 100" aria-hidden="true">
              {['nos-lacre-e', 'nos-lacre-d'].map((lado, i) => (
                <g key={lado} className={lado}>
                  <clipPath id={lado}>
                    <path d={i ? 'M52 -5L46 22L56 41L47 62L54 105H110V-5Z' : 'M52 -5L46 22L56 41L47 62L54 105H-10V-5Z'} />
                  </clipPath>
                  <g clipPath={`url(#${lado})`}>
                    <path d="M50 4C64 1 71 10 81 15C93 21 91 33 95 45C99 58 91 66 87 77C82 89 70 88 59 94C47 100 39 92 27 89C14 86 14 74 8 63C1 51 7 43 9 31C11 18 23 17 32 10C38 5 43 5 50 4Z" fill="#c2182f" />
                    <circle cx="50" cy="50" r="33" fill="#a81128" />
                    <circle cx="50" cy="51.5" r="31.5" fill="#d8233c" />
                    <path d="M50 42C45 31 30 34 31 47C32 58 43 64 50 71C57 64 68 58 69 47C70 34 55 31 50 42Z" fill="#a81128" />
                    <path d="M50 44C45.500 34 32.500 36.500 33 47.500C34 57 44 63 50 69C56 63 66 57 67 47.500C67.500 36.500 54.500 34 50 44Z" fill="#ec4459" />
                  </g>
                </g>
              ))}
            </svg>
          </button>
        </div>
      </div>

      <div className="nos-porta-texto">
        <h1>Para {nome}</h1>
        {trancado ? (
          <form onSubmit={conferir}>
            <label htmlFor="nos-senha">{dica.trim() || 'Qual é a nossa senha?'}</label>
            <div className="nos-senha">
              <input
                id="nos-senha"
                value={senha}
                onChange={(e) => {
                  setSenha(e.target.value);
                  setErro(null);
                }}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={60}
                aria-invalid={erro ? true : undefined}
                aria-describedby="nos-senha-erro"
              />
              <button type="submit" disabled={conferindo || !senha.trim()}>
                {conferindo ? 'Vendo…' : 'Entrar'}
              </button>
            </div>
            <p id="nos-senha-erro" className="nos-senha-erro" role="status">
              {erro}
            </p>
          </form>
        ) : (
          <p className="nos-toque">Toque no lacre para abrir</p>
        )}
      </div>
    </div>
  );
}
