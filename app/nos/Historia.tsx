'use client';

import { useCallback, useRef, useState } from 'react';
import type { DadosPagina } from '@/lib/cincoAnos';
import Abertura from './Abertura';
import Linha from './Linha';
import Musica, { type ControleMusica } from './Musica';

type Abrir = (codigo: string, senha: string) => Promise<{ ok: true; dados: DadosPagina } | { ok: false; erro: string }>;

// Primeiro o envelope (com a senha), depois a linha do tempo.
export default function Historia({
  codigo,
  paraQuem,
  dica,
  inicial,
  abrir
}: {
  codigo: string;
  paraQuem: string;
  dica: string;
  inicial: DadosPagina | null;
  abrir: Abrir;
}) {
  const [dados, setDados] = useState(inicial);
  const [comecou, setComecou] = useState(false);
  const [envelope, setEnvelope] = useState(true);
  const musica = useRef<ControleMusica>(null);
  const comecar = useCallback(() => setComecou(true), []);
  const terminar = useCallback(() => setEnvelope(false), []);

  async function tentar(senha: string): Promise<string | null> {
    const r = await abrir(codigo, senha).catch(() => ({ ok: false as const, erro: 'A conexão falhou. Tenta de novo?' }));
    if (!r.ok) return r.erro;
    setDados(r.dados);
    return null;
  }

  return (
    <>
      {dados?.musica && <Musica ref={musica} url={dados.musica.path} inicio={dados.musica.inicio} volume={dados.musica.volume} mostrar={!envelope} />}
      {comecou && dados && <Linha dados={dados} />}
      {envelope && (
        <Abertura
          paraQuem={paraQuem}
          dica={dica}
          trancado={!dados}
          sensor={Boolean(dados?.fundo.sensor && dados.fundo.paralaxe > 0)}
          tentar={tentar}
          aoTocar={() => musica.current?.tocar()}
          aoAbrir={comecar}
          aoTerminar={terminar}
        />
      )}
    </>
  );
}
