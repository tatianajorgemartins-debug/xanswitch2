'use client';

import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { amplitudeDoVolume } from '@/lib/cincoAnos';
import { baixarVolumeMp3 } from './mp3Volume';

export type ControleMusica = { tocar: () => void };

// Música de fundo: entra subindo o volume no toque do lacre, repete até o fim
// e para sozinha quando ela sai da página (ligação, outro app).
export default function Musica({
  ref,
  url,
  inicio,
  volume,
  mostrar
}: {
  ref: Ref<ControleMusica>;
  url: string;
  inicio: number;
  volume: number;
  mostrar: boolean;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const subida = useRef<ReturnType<typeof setInterval>>(undefined);
  // iPhone: enquanto o arquivo mais baixo não fica pronto, toca sem som.
  const preparando = useRef(false);
  const [tocando, setTocando] = useState(false);
  const alvo = amplitudeDoVolume(volume);
  const comInicio = (u: string) => (inicio > 0 ? `${u}#t=${inicio}` : u);

  function tocar() {
    const a = audio.current;
    if (!a) return;
    clearInterval(subida.current);
    a.muted = preparando.current;
    a.volume = 0;
    a.play().catch(() => setTocando(false));
    let passo = 0;
    subida.current = setInterval(() => {
      passo++;
      a.volume = Math.min(1, alvo * Math.min(1, passo / 25));
      if (passo >= 25) clearInterval(subida.current);
    }, 100);
  }
  useImperativeHandle(ref, () => ({ tocar }));

  // O iPhone ignora audio.volume. Nele, baixa o som dentro do próprio MP3.
  useEffect(() => {
    const a = audio.current;
    if (!a || alvo >= 0.99) return;
    const teste = document.createElement('audio');
    teste.volume = 0.5;
    if (Math.abs(teste.volume - 0.5) < 0.01) return;

    let vivo = true;
    let local = '';
    preparando.current = true;
    (async () => {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const pronto = baixarVolumeMp3(new Uint8Array(await r.arrayBuffer()), alvo);
      if (!pronto) throw new Error('formato sem ajuste');
      if (!vivo) return;
      const tocava = !a.paused;
      local = URL.createObjectURL(new Blob([pronto], { type: 'audio/mpeg' }));
      a.src = comInicio(local);
      a.muted = false;
      if (tocava) await a.play();
    })()
      .catch((err) => console.warn('[música] volume original:', err))
      .finally(() => {
        if (!vivo) return;
        preparando.current = false;
        a.muted = false;
      });
    return () => {
      vivo = false;
      if (local) URL.revokeObjectURL(local);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, alvo]);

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
        src={comInicio(url)}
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
