'use client';

import { useState } from 'react';
import { centroDe, estourar, menosMovimento, vibrar } from './movimento';

type Opcao = { texto: string; reacao: string; certa: boolean };

// Pergunta com uma reação pra cada resposta. Se nenhuma estiver marcada como
// certa, qualquer uma vale.
export default function Quiz({ pergunta, opcoes }: { pergunta: string; opcoes: Opcao[] }) {
  const [tentadas, setTentadas] = useState<number[]>([]);
  const temCerta = opcoes.some((o) => o.certa);
  const ultima = tentadas[tentadas.length - 1];
  const acertou = tentadas.some((i) => opcoes[i].certa || !temCerta);

  function responder(i: number, el: HTMLElement) {
    if (acertou || tentadas.includes(i)) return;
    setTentadas((t) => [...t, i]);
    if (opcoes[i].certa || !temCerta) {
      vibrar([20, 50, 30]);
      estourar(...centroDe(el), 40);
    } else {
      vibrar(60);
      if (!menosMovimento()) {
        el.animate([0, -8, 7, -5, 3, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 380 });
      }
    }
  }

  return (
    <div className="nos-quiz">
      <h2>{pergunta}</h2>
      <ul>
        {opcoes.map((o, i) => {
          const foi = tentadas.includes(i);
          const boa = foi && (o.certa || !temCerta);
          return (
            <li key={i}>
              <button
                type="button"
                className={boa ? 'is-certa' : foi ? 'is-errada' : ''}
                disabled={foi || acertou}
                onClick={(e) => responder(i, e.currentTarget)}
              >
                {o.texto}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="nos-reacao" role="status" key={ultima ?? 'nada'}>
        {ultima !== undefined && (opcoes[ultima].reacao.trim() || (acertou ? 'Acertou!' : 'Não foi essa. Tenta outra!'))}
      </p>
    </div>
  );
}
