'use client';

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';

export type ControleMusica = { tocar: () => void };

// Música de fundo: entra subindo o volume no toque do lacre, repete até o fim
// e para sozinha quando ela sai da página (ligação, outro app).
export default function Musica({ ref, url, inicio, mostrar }: { ref: Ref<ControleMusica>; url: string; inicio: number; mostrar: boolean }) {
  const audio = useRef<HTMLAudioElement>(null);
  const subida = useRef<ReturnType<typeof setInterval>>(undefined);
  const [tocando, setTocando] = useState(false);

  function tocar() {
    const a = audio.current;
    if (!a) return;
    clearInterval(subida.current);
    a.volume = 0; // o iPhone ignora: lá a música já entra no volume do aparelho
    a.play().catch(() => setTocando(false));
    subida.current = setInterval(() => {
      a.volume = Math.min(1, a.volume + 0.04);
      if (a.volume >= 1) clearInterval(subida.current);
    }, 100);
  }
  useImperativeHandle(ref, () => ({ tocar }));

  useEffect(() => {
    let voltar = false;
    const mudou = () => {
      const a = audio.current;
      if (!a) return;
      if (document.visibilityState === 'hidden') {
        voltar = !a.paused;
        a.pause();
      } else if (voltar) {
        voltar = false;
        a.play().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', mudou);
    return () => {
      document.removeEventListener('visibilitychange', mudou);
      clearInterval(subida.current);
    };
  }, []);

  return (
    <>
      <audio
        ref={audio}
        src={inicio > 0 ? `${url}#t=${inicio}` : url}
        preload="auto"
        loop
        onPlay={() => setTocando(true)}
        onPause={() => setTocando(false)}
      />
      {mostrar && (
        <button
          type="button"
          className={`nos-som${tocando ? ' is-tocando' : ''}`}
          aria-label={tocando ? 'Pausar a música' : 'Tocar a música'}
          onClick={() => (tocando ? audio.current?.pause() : tocar())}
        >
          {tocando ? (
            <span aria-hidden="true"><i /><i /><i /></span>
          ) : (
            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
              <path d="M8 5.5V18.5L19 12Z" />
            </svg>
          )}
        </button>
      )}
    </>
  );
}
