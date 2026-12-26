'use client';

import { Fragment, useEffect, useRef, useState } from 'react';
import { menosMovimento } from './movimento';

// A carta se escreve palavra por palavra. A caneta espera quando chega no
// pé da tela, pra ela nunca perder um pedaço; tocar mostra tudo.
export default function Carta({ titulo, texto, assinatura }: { titulo: string; texto: string; assinatura: string }) {
  const papel = useRef<HTMLDivElement>(null);
  const [tudo, setTudo] = useState(false);

  useEffect(() => {
    const p = papel.current;
    if (!p) return;
    const palavras = [...p.querySelectorAll<HTMLElement>('[data-w]')];
    if (tudo || menosMovimento()) {
      palavras.forEach((w) => w.classList.add('escrita'));
      return;
    }
    let i = palavras.findIndex((w) => !w.classList.contains('escrita'));
    let espera: ReturnType<typeof setTimeout>;
    const escrever = () => {
      if (i < 0 || i >= palavras.length) {
        setTudo(true);
        return;
      }
      const w = palavras[i];
      if (w.getBoundingClientRect().bottom > window.innerHeight * 0.9) {
        espera = setTimeout(escrever, 140);
        return;
      }
      const letras = w.textContent?.length ?? 1;
      const duracao = 60 + letras * 24;
      w.style.setProperty('--d', `${duracao}ms`);
      w.classList.add('escrita');
      i++;
      const pausa = /[.!?…]$/.test(w.textContent ?? '') ? 300 : /[,;:]$/.test(w.textContent ?? '') ? 130 : 20;
      espera = setTimeout(escrever, duracao * 0.8 + pausa);
    };
    espera = setTimeout(escrever, 500);
    return () => clearTimeout(espera);
  }, [tudo, texto]);

  const escrita = (s: string) =>
    s.split(/\s+/).filter(Boolean).map((w, k) => (
      <Fragment key={k}>
        <span data-w="">{w}</span>{' '}
      </Fragment>
    ));

  return (
    <div className="nos-carta" ref={papel} onClick={() => setTudo(true)}>
      {titulo.trim() && <h2>{escrita(titulo)}</h2>}
      {texto.split(/\n+/).filter((l) => l.trim()).map((l, i) => (
        <p key={i}>{escrita(l)}</p>
      ))}
      {assinatura.trim() && <p className="nos-assinatura">{escrita(assinatura)}</p>}
      {!tudo && (
        <button type="button" className="nos-discreto">
          Mostrar a carta toda
        </button>
      )}
    </div>
  );
}
