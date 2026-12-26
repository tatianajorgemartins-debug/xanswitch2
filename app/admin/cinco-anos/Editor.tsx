'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BUCKET_FOTOS, BUCKET_MUSICA, FUNDO_LIMITES, FUNDO_PADRAO, LIMITE_BLOCOS, LIMITE_MUSICA_MB, VOLUME_PADRAO, amplitudeDoVolume, blocoPronto, fotosDe, normalizarSenha, type Bloco, type CincoAnos, type Foto, type Fundo, type Musica, type TipoBloco } from '@/lib/cincoAnos';
import { pintarFundo } from '@/app/nos/fundo';
import { getSupabaseBrowser } from '@/lib/supabaseBrowser';
import { autorizarFotoAction, autorizarMusicaAction, salvarCincoAnosAction } from './actions';
import { prepararFoto } from './prepararFoto';

const NOMES: Record<TipoBloco, string> = { foto: 'Foto', texto: 'Texto', quiz: 'Quiz', raspadinha: 'Raspadinha', roleta: 'Roleta do date' };

const novoId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

function novoBloco(tipo: Exclude<TipoBloco, 'foto'>): Bloco {
  const id = novoId();
  if (tipo === 'texto') return { id, tipo, titulo: '', texto: '' };
  if (tipo === 'quiz') {
    return { id, tipo, pergunta: '', opcoes: [{ texto: '', reacao: '', certa: true }, { texto: '', reacao: '', certa: false }, { texto: '', reacao: '', certa: false }] };
  }
  if (tipo === 'raspadinha') return { id, tipo, chamada: '', recado: '', foto: null };
  return { id, tipo, titulo: '', opcoes: ['', '', '', ''] };
}

function resumo(b: Bloco): string {
  if (b.tipo === 'foto') return b.legenda || 'Sem legenda';
  if (b.tipo === 'texto') return b.titulo || b.texto || 'Vazio';
  if (b.tipo === 'quiz') return b.pergunta || 'Sem pergunta';
  if (b.tipo === 'raspadinha') return b.recado || b.chamada || 'Sem recado';
  return b.titulo || b.opcoes.filter(Boolean).join(', ') || 'Sem opções';
}

type Situacao = 'salvo' | 'mudou' | 'salvando' | 'erro' | 'travado';

export default function Editor({ inicial, minisIniciais, musicaInicial }: { inicial: CincoAnos; minisIniciais: Record<string, string>; musicaInicial: string | null }) {
  const [d, setD] = useState(inicial);
  const [minis, setMinis] = useState(minisIniciais);
  const [aberto, setAberto] = useState<string | null>(null);
  const [inserirEm, setInserirEm] = useState<number | null>(null);
  const [situacao, setSituacao] = useState<Situacao>('salvo');
  const [erro, setErro] = useState<string | null>(null);
  const [envio, setEnvio] = useState<{ feitas: number; total: number } | null>(null);
  const [falhas, setFalhas] = useState<string[]>([]);
  const [copiado, setCopiado] = useState(false);
  const arquivos = useRef<HTMLInputElement>(null);
  const destino = useRef<{ posicao: number } | { raspadinha: string }>({ posicao: 0 });

  // ---------- Salvar sozinho ----------
  const dadosRef = useRef(d);
  const versao = useRef(inicial.versao);
  const salvando = useRef(false);
  const pendente = useRef(false);
  const travado = useRef(false);
  const relogio = useRef<ReturnType<typeof setTimeout>>(undefined);

  const salvar = useCallback(async () => {
    clearTimeout(relogio.current);
    if (travado.current || salvando.current || !pendente.current) return;
    salvando.current = true;
    pendente.current = false;
    setSituacao('salvando');
    const r = await salvarCincoAnosAction(dadosRef.current, versao.current).catch(() => ({
      ok: false as const,
      erro: 'Sem conexão. Vou tentar de novo sozinho.',
      travar: false
    }));
    salvando.current = false;
    if (r.ok) {
      versao.current = r.versao;
      setErro(null);
      if (pendente.current) relogio.current = setTimeout(salvar, 300);
      else setSituacao('salvo');
      return;
    }
    setErro(r.erro);
    if (r.travar) {
      travado.current = true;
      setSituacao('travado');
      return;
    }
    pendente.current = true;
    setSituacao('erro');
    relogio.current = setTimeout(salvar, 6000);
  }, []);

  const mudar = useCallback(
    (f: (d: CincoAnos) => CincoAnos) => {
      dadosRef.current = f(dadosRef.current);
      setD(dadosRef.current);
      if (travado.current) return;
      pendente.current = true;
      setSituacao((s) => (s === 'salvando' ? s : 'mudou'));
      clearTimeout(relogio.current);
      relogio.current = setTimeout(salvar, 1200);
    },
    [salvar]
  );

  useEffect(() => {
    const aviso = (e: BeforeUnloadEvent) => {
      if (pendente.current || salvando.current) e.preventDefault();
    };
    const escondeu = () => {
      if (document.visibilityState === 'hidden') void salvar();
    };
    window.addEventListener('beforeunload', aviso);
    document.addEventListener('visibilitychange', escondeu);
    return () => {
      window.removeEventListener('beforeunload', aviso);
      document.removeEventListener('visibilitychange', escondeu);
      clearTimeout(relogio.current);
    };
  }, [salvar]);

  // ---------- Blocos ----------
  const mudarBloco = useCallback(
    (id: string, parte: Partial<Bloco>) => mudar((a) => ({ ...a, blocos: a.blocos.map((b) => (b.id === id ? ({ ...b, ...parte } as Bloco) : b)) })),
    [mudar]
  );
  const mover = useCallback(
    (de: number, para: number) =>
      mudar((a) => {
        if (para < 0 || para >= a.blocos.length || de === para) return a;
        const blocos = [...a.blocos];
        const [b] = blocos.splice(de, 1);
        blocos.splice(para, 0, b);
        return { ...a, blocos };
      }),
    [mudar]
  );
  function inserir(tipo: TipoBloco, posicao: number) {
    setInserirEm(null);
    if (tipo === 'foto') {
      destino.current = { posicao };
      arquivos.current?.click();
      return;
    }
    const b = novoBloco(tipo);
    mudar((a) => ({ ...a, blocos: [...a.blocos.slice(0, posicao), b, ...a.blocos.slice(posicao)] }));
    setAberto(b.id);
  }

  // ---------- Fotos ----------
  async function enviarUma(arquivo: File): Promise<Foto> {
    const p = await prepararFoto(arquivo);
    const t = await autorizarFotoAction(p.ext);
    if (!t.ok) throw new Error(t.erro);
    const bucket = (await getSupabaseBrowser()).storage.from(BUCKET_FOTOS);
    const r = await Promise.all([
      bucket.uploadToSignedUrl(t.grande.path, t.grande.token, p.grande, { contentType: p.tipo }),
      bucket.uploadToSignedUrl(t.mini.path, t.mini.token, p.mini, { contentType: p.tipo })
    ]);
    const ruim = r.find((x) => x.error);
    if (ruim?.error) throw new Error(`"${arquivo.name}" não subiu: ${ruim.error.message}`);
    setMinis((m) => ({ ...m, [t.mini.path]: URL.createObjectURL(p.mini) }));
    return { path: t.grande.path, mini: t.mini.path, w: p.w, h: p.h };
  }

  async function enviar(lista: File[]) {
    if (!lista.length || envio) return;
    const alvo = destino.current;
    setFalhas([]);
    if ('raspadinha' in alvo) lista = lista.slice(0, 1);
    const cabem = LIMITE_BLOCOS - dadosRef.current.blocos.length;
    if ('posicao' in alvo && lista.length > cabem) {
      setFalhas([`O limite é de ${LIMITE_BLOCOS} itens. Só as ${cabem} primeiras fotos foram enviadas.`]);
      lista = lista.slice(0, cabem);
    }
    setEnvio({ feitas: 0, total: lista.length });
    let depoisDe: string | null = 'posicao' in alvo ? (dadosRef.current.blocos[alvo.posicao - 1]?.id ?? null) : null;
    // Uma por vez: mantém a ordem escolhida e não estoura a memória do celular.
    for (let i = 0; i < lista.length; i++) {
      try {
        const foto = await enviarUma(lista[i]);
        if ('raspadinha' in alvo) mudarBloco(alvo.raspadinha, { foto });
        else {
          const b: Bloco = { id: novoId(), tipo: 'foto', foto, foco: 'meio', legenda: '', data: '', historia: '' };
          const ref = depoisDe;
          mudar((a) => {
            const k = ref ? a.blocos.findIndex((x) => x.id === ref) + 1 : 0;
            return { ...a, blocos: [...a.blocos.slice(0, k), b, ...a.blocos.slice(k)] };
          });
          depoisDe = b.id;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : `"${lista[i].name}" não subiu.`;
        setFalhas((f) => [...f, msg]);
      }
      setEnvio({ feitas: i + 1, total: lista.length });
    }
    setEnvio(null);
  }

  // ---------- Arrastar ----------
  // A lista só muda quando solta: durante o arraste as linhas apenas se
  // deslocam, senão o celular perde o toque no meio do caminho.
  const lista = useRef<HTMLOListElement>(null);
  function arrastar(e: React.PointerEvent<HTMLButtonElement>, de: number) {
    if (e.button !== 0 || !lista.current) return;
    e.preventDefault();
    setInserirEm(null);
    const itens = [...lista.current.querySelectorAll<HTMLElement>(':scope > li[data-item]')];
    const topos = itens.map((el) => el.getBoundingClientRect().top + window.scrollY);
    const alturas = itens.map((el) => el.offsetHeight);
    const passo = alturas[de] + 30;
    const id = e.pointerId;
    const y0 = e.clientY + window.scrollY;
    let dedo = e.clientY;
    let para = de;
    let q = 0;
    itens[de].classList.add('is-arrastando');
    const quadro = () => {
      const borda = 110;
      const cima = borda - dedo;
      const baixo = dedo - (window.innerHeight - borda - 60);
      if (cima > 0) window.scrollBy(0, -Math.min(16, cima / 6));
      else if (baixo > 0) window.scrollBy(0, Math.min(16, baixo / 6));
      const dy = dedo + window.scrollY - y0;
      itens[de].style.transform = `translateY(${dy}px)`;
      const meio = topos[de] + alturas[de] / 2 + dy;
      para = de;
      for (let k = 0; k < itens.length; k++) {
        const centro = topos[k] + alturas[k] / 2;
        if (k < de && meio < centro) para = Math.min(para, k);
        if (k > de && meio > centro) para = Math.max(para, k);
      }
      itens.forEach((el, k) => {
        if (k === de) return;
        const desvio = k > de && k <= para ? -passo : k < de && k >= para ? passo : 0;
        el.style.transform = desvio ? `translateY(${desvio}px)` : '';
      });
      q = requestAnimationFrame(quadro);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId === id) dedo = ev.clientY;
    };
    const fim = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      cancelAnimationFrame(q);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', fim);
      window.removeEventListener('pointercancel', fim);
      itens.forEach((el) => {
        el.style.transition = 'none';
        el.style.transform = '';
        el.classList.remove('is-arrastando');
        requestAnimationFrame(() => (el.style.transition = ''));
      });
      if (ev.type === 'pointerup') mover(de, para);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', fim);
    window.addEventListener('pointercancel', fim);
    q = requestAnimationFrame(quadro);
  }

  const link = `/nos/${d.codigo}`;
  async function copiar() {
    try {
      await navigator.clipboard.writeText(window.location.origin + link);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2500);
    } catch {
      setErro('Não deu pra copiar. Segure o dedo no link e copie por ali.');
    }
  }

  const semSenha = !normalizarSenha(d.senha);
  const textoSituacao = {
    salvo: 'Tudo salvo',
    mudou: 'Salvando em instantes…',
    salvando: 'Salvando…',
    erro: 'Ainda não salvou',
    travado: 'Edição travada'
  }[situacao];

  return (
    <div className="ca">
      <input
        ref={arquivos}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const l = [...(e.target.files ?? [])];
          e.target.value = '';
          void enviar(l);
        }}
      />
      <header className="ca-topo">
        <Link href="/admin">← Painel da loja</Link>
        <h1>Nossos 5 anos</h1>
        <p>Tudo que você muda aqui salva sozinho. Ela só vê o que está nesta página depois de abrir o link e acertar a senha.</p>
      </header>

      <section className="ca-secao">
        <h2>O link e a senha</h2>
        <div className="ca-link">
          <code>www.xanswitch.com.br{link}</code>
          <button type="button" onClick={copiar}>{copiado ? 'Copiado' : 'Copiar'}</button>
        </div>
        <div className="ca-dupla">
          <Campo rotulo="Senha de vocês" valor={d.senha} max={60} aoMudar={(senha) => mudar((a) => ({ ...a, senha }))} exemplo="01/01/2022" ajuda="Tanto faz maiúscula, acento, barra ou espaço." />
          <Campo rotulo="Pergunta que aparece pra ela" valor={d.dica} max={160} aoMudar={(dica) => mudar((a) => ({ ...a, dica }))} exemplo="Que dia tudo começou?" />
        </div>
        {semSenha && <p className="ca-alerta">Sem senha a página fica fechada: ela não consegue entrar.</p>}
      </section>

      <section className="ca-secao">
        <h2>Capa</h2>
        <div className="ca-dupla">
          <Campo rotulo="Nome dela (ou apelido)" valor={d.paraQuem} max={40} aoMudar={(paraQuem) => mudar((a) => ({ ...a, paraQuem }))} ajuda="Aparece no envelope: Para …" />
          <Campo rotulo="Seu nome" valor={d.deQuem} max={40} aoMudar={(deQuem) => mudar((a) => ({ ...a, deQuem }))} />
        </div>
        <Campo rotulo="Título" valor={d.titulo} max={90} aoMudar={(titulo) => mudar((a) => ({ ...a, titulo }))} />
        <Campo rotulo="Recadinho embaixo do título" valor={d.aviso} max={80} aoMudar={(aviso) => mudar((a) => ({ ...a, aviso }))} ajuda="Em branco, não aparece." />
      </section>

      <AjusteMusica musica={d.musica} urlInicial={musicaInicial} mudar={(musica) => mudar((a) => ({ ...a, musica }))} />

      <AjusteFundo
        fundo={d.fundo}
        fotos={fotosDe(d.blocos.filter((b) => b.tipo === 'foto')).map((f) => minis[f.mini]).filter(Boolean)}
        mudar={(p) => mudar((a) => ({ ...a, fundo: { ...a.fundo, ...p } }))}
      />

      <section className="ca-secao">
        <div className="ca-cabeca">
          <h2>A linha do tempo</h2>
          <button type="button" className="ca-forte" disabled={Boolean(envio)} onClick={() => inserir('foto', d.blocos.length)}>
            {envio ? `Enviando ${Math.min(envio.feitas + 1, envio.total)} de ${envio.total}` : 'Adicionar fotos'}
          </button>
        </div>
        <p className="ca-nota">Dá pra escolher várias fotos de uma vez. Arraste pelo pontilhado pra mudar a ordem, toque num item pra editar e use o + pra colocar algo no meio.</p>
        {falhas.map((f, i) => <p key={i} className="ca-alerta" role="alert">{f}</p>)}

        <ol className="ca-lista" ref={lista}>
          <Inserir posicao={0} aberto={inserirEm === 0} abrir={setInserirEm} inserir={inserir} vazio={d.blocos.length === 0} />
          {d.blocos.map((b, i) => (
            <li key={b.id} data-item="" className={aberto === b.id ? 'is-aberto' : ''}>
              <div className="ca-item">
                <button type="button" className="ca-puxador" aria-label="Arrastar pra mudar a ordem" onPointerDown={(e) => arrastar(e, i)}>
                  <svg viewBox="0 0 16 24" width="16" height="24" fill="currentColor" aria-hidden="true">
                    {[4, 12, 20].flatMap((y) => [4, 12].map((x) => <circle key={`${x}${y}`} cx={x} cy={y} r="2" />))}
                  </svg>
                </button>
                <button type="button" className="ca-abrir" aria-expanded={aberto === b.id} onClick={() => setAberto(aberto === b.id ? null : b.id)}>
                  <span className={`ca-mini tipo-${b.tipo}`}>
                    {'foto' in b && b.foto ? <img src={minis[b.foto.mini]} alt="" loading="lazy" /> : NOMES[b.tipo][0]}
                  </span>
                  <span className="ca-resumo">
                    <b>{resumo(b)}</b>
                    <small>{NOMES[b.tipo]}{!blocoPronto(b) && ' · incompleto, não aparece ainda'}</small>
                  </span>
                </button>
              </div>
              {aberto === b.id && (
                <div className="ca-editor">
                  <Campos b={b} mudar={(p) => mudarBloco(b.id, p)} ocupado={Boolean(envio)} minis={minis} pedirFoto={() => {
                    destino.current = { raspadinha: b.id };
                    arquivos.current?.click();
                  }} />
                  <div className="ca-acoes">
                    <button type="button" disabled={i === 0} onClick={() => mover(i, i - 1)}>Subir</button>
                    <button type="button" disabled={i === d.blocos.length - 1} onClick={() => mover(i, i + 1)}>Descer</button>
                    <Apagar aoApagar={() => mudar((a) => ({ ...a, blocos: a.blocos.filter((x) => x.id !== b.id) }))} />
                  </div>
                </div>
              )}
              <Inserir posicao={i + 1} aberto={inserirEm === i + 1} abrir={setInserirEm} inserir={inserir} />
            </li>
          ))}
        </ol>
      </section>

      <section className="ca-secao">
        <h2>A carta do final</h2>
        <p className="ca-nota">Ela se escreve sozinha na tela, no fim da página. Se deixar em branco, não aparece.</p>
        <Campo rotulo="Começo" valor={d.carta.titulo} max={90} exemplo="Meu amor," aoMudar={(titulo) => mudar((a) => ({ ...a, carta: { ...a.carta, titulo } }))} />
        <Campo rotulo="Carta" valor={d.carta.texto} max={12000} linhas={12} aoMudar={(texto) => mudar((a) => ({ ...a, carta: { ...a.carta, texto } }))} />
        <Campo rotulo="Assinatura" valor={d.carta.assinatura} max={60} aoMudar={(assinatura) => mudar((a) => ({ ...a, carta: { ...a.carta, assinatura } }))} />
      </section>

      <footer className="ca-barra">
        <p role="status" className={situacao === 'erro' || situacao === 'travado' ? 'is-ruim' : ''}>
          <b>{textoSituacao}</b>
          {erro && <span>{erro}</span>}
        </p>
        {situacao === 'travado' ? (
          <button type="button" onClick={() => window.location.reload()}>Recarregar</button>
        ) : (
          <>
            <a href={`${link}?como=ela`} target="_blank" rel="noreferrer">Testar com senha</a>
            <a className="ca-forte" href={link} target="_blank" rel="noreferrer">Ver página</a>
          </>
        )}
      </footer>
    </div>
  );
}

const relogioDe = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function AjusteMusica({ musica, urlInicial, mudar }: { musica: Musica | null; urlInicial: string | null; mudar: (m: Musica | null) => void }) {
  const [url, setUrl] = useState(urlInicial);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const campo = useRef<HTMLInputElement>(null);
  const player = useRef<HTMLAudioElement>(null);
  const volume = musica?.volume;

  // A prévia toca no mesmo volume da página.
  useEffect(() => {
    if (player.current && volume !== undefined) player.current.volume = amplitudeDoVolume(volume);
  }, [volume, url]);

  async function enviar(arquivo: File) {
    setErro(null);
    const ext = /\.m4a$/i.test(arquivo.name) || /mp4|m4a/.test(arquivo.type) ? 'm4a' : 'mp3';
    if (ext === 'mp3' && !/\.mp3$/i.test(arquivo.name) && !/mpeg|mp3/.test(arquivo.type)) return setErro('Escolha um arquivo MP3 (ou M4A).');
    if (arquivo.size > LIMITE_MUSICA_MB * 1024 * 1024) return setErro(`O arquivo passa de ${LIMITE_MUSICA_MB} MB. Use um MP3 menor.`);
    const local = URL.createObjectURL(arquivo);
    setEnviando(true);
    try {
      // Confere se o arquivo toca mesmo antes de enviar.
      await new Promise<void>((ok, falha) => {
        const a = new Audio();
        const t = setTimeout(ok, 5000);
        a.onloadedmetadata = () => {
          clearTimeout(t);
          ok();
        };
        a.onerror = () => {
          clearTimeout(t);
          falha(new Error('Esse arquivo não toca aqui. Tente outro MP3.'));
        };
        a.src = local;
      });
      const r = await autorizarMusicaAction(ext);
      if (!r.ok) throw new Error(r.erro);
      const { error } = await (await getSupabaseBrowser()).storage
        .from(BUCKET_MUSICA)
        .uploadToSignedUrl(r.ticket.path, r.ticket.token, arquivo.slice(0, arquivo.size, ext === 'm4a' ? 'audio/mp4' : 'audio/mpeg'), {
          contentType: ext === 'm4a' ? 'audio/mp4' : 'audio/mpeg'
        });
      if (error) throw new Error(`A música não subiu: ${error.message}`);
      setUrl(local);
      mudar({ path: r.ticket.path, nome: arquivo.name.replace(/\.[^.]+$/, ''), inicio: 0, volume: musica?.volume ?? VOLUME_PADRAO });
    } catch (err) {
      URL.revokeObjectURL(local);
      setErro(err instanceof Error ? err.message : 'A música não subiu.');
    }
    setEnviando(false);
  }

  return (
    <section className="ca-secao">
      <h2>Música</h2>
      <p className="ca-nota">Começa quando ela toca no lacre e fica tocando do começo ao fim, repetindo se acabar. Ela tem um botão pra pausar.</p>
      <input
        ref={campo}
        type="file"
        accept=".mp3,.m4a,audio/mpeg,audio/mp4"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void enviar(f);
        }}
      />
      {musica && (
        <>
          <p className="ca-musica-nome">{musica.nome || 'Sua música'}</p>
          {url && <audio ref={player} src={url} controls preload="metadata" />}
          <label className="ca-faixa">
            <span>Volume na página<i>{musica.volume}</i></span>
            <input type="range" min={5} max={100} value={musica.volume} onChange={(e) => mudar({ ...musica, volume: Number(e.target.value) })} />
            <small><span>bem baixinho</span><span>original do arquivo</span></small>
          </label>
          <p className="ca-nota">Dê o play e mexa na barra pra ouvir. Se você estiver num iPhone, a prévia daqui toca sempre no volume original, mas a página respeita a barra.</p>
          <p className="ca-nota">Na página ela começa em <b>{relogioDe(musica.inicio)}</b>. Pra começar no refrão, leve o player até lá e toque no botão.</p>
          <div className="ca-acoes">
            <button type="button" disabled={!url} onClick={() => mudar({ ...musica, inicio: Math.round((player.current?.currentTime ?? 0) * 10) / 10 })}>Começar neste ponto</button>
            {musica.inicio > 0 && <button type="button" onClick={() => mudar({ ...musica, inicio: 0 })}>Começar do zero</button>}
          </div>
        </>
      )}
      {erro && <p className="ca-alerta" role="alert">{erro}</p>}
      <div className="ca-acoes">
        <button type="button" className={musica ? '' : 'ca-forte'} disabled={enviando} onClick={() => campo.current?.click()}>
          {enviando ? 'Enviando a música…' : musica ? 'Trocar música' : 'Enviar MP3'}
        </button>
        {musica && !enviando && <Apagar key={musica.path} aoApagar={() => mudar(null)} />}
      </div>
    </section>
  );
}

const AJUSTES: { chave: keyof typeof FUNDO_LIMITES; rotulo: string; de: string; ate: string }[] = [
  { chave: 'desfoque', rotulo: 'Desfoque', de: 'nítido', ate: 'bem borrado' },
  { chave: 'escuro', rotulo: 'Escurecimento', de: 'claro', ate: 'escuro' },
  { chave: 'roxo', rotulo: 'Filtro roxo', de: 'cores da foto', ate: 'todo roxo' }
];

// Fundo com a foto do momento, com prévia usando o mesmo desenho da página.
function AjusteFundo({ fundo, fotos, mudar }: { fundo: Fundo; fotos: string[]; mudar: (p: Partial<Fundo>) => void }) {
  const tela = useRef<HTMLCanvasElement>(null);
  const [qual, setQual] = useState(0);
  const src = fotos.length ? fotos[qual % fotos.length] : null;

  useEffect(() => {
    const c = tela.current;
    if (!c || !src || !fundo.foto) return;
    let vale = true;
    const img = new Image();
    img.onload = () => {
      const caixa = c.parentElement;
      if (vale && caixa) pintarFundo(c, img, fundo, caixa.offsetWidth, caixa.offsetHeight);
    };
    img.src = src;
    return () => {
      vale = false;
    };
  }, [fundo, src]);

  const faixa = (a: { chave: keyof typeof FUNDO_LIMITES; rotulo: string; de: string; ate: string }) => (
    <label key={a.chave} className="ca-faixa">
      <span>{a.rotulo}<i>{fundo[a.chave]}</i></span>
      <input type="range" min={FUNDO_LIMITES[a.chave][0]} max={FUNDO_LIMITES[a.chave][1]} value={fundo[a.chave]} onChange={(e) => mudar({ [a.chave]: Number(e.target.value) })} />
      <small><span>{a.de}</span><span>{a.ate}</span></small>
    </label>
  );

  return (
    <section className="ca-secao">
      <h2>Fundo e profundidade</h2>
      <label className="ca-marca">
        <input type="checkbox" checked={fundo.foto} onChange={(e) => mudar({ foto: e.target.checked })} />
        <span>Usar a foto do momento como fundo</span>
      </label>
      {fundo.foto && (
        <div className="ca-fundo">
          <div className="ca-tela">
            {src ? (
              <>
                <div className="ca-tela-fundo"><canvas ref={tela} aria-hidden="true" /></div>
                <div className="ca-tela-foto"><img src={src} alt="Prévia da foto na página" /></div>
                <p>O texto fica assim</p>
              </>
            ) : (
              <p>Adicione uma foto pra ver a prévia aqui.</p>
            )}
          </div>
          <div className="ca-faixas">
            {AJUSTES.map(faixa)}
            {fotos.length > 1 && <button type="button" onClick={() => setQual((q) => q + 1)}>Testar com outra foto</button>}
          </div>
        </div>
      )}
      {faixa({ chave: 'paralaxe', rotulo: 'Força do paralax', de: 'desligado', ate: 'bem forte' })}
      {fundo.paralaxe > 0 && (
        <>
          <label className="ca-marca">
            <input type="checkbox" checked={fundo.sensor} onChange={(e) => mudar({ sensor: e.target.checked })} />
            <span>Reagir quando ela inclinar o celular</span>
          </label>
          {fundo.sensor && <p className="ca-nota">No iPhone, aparece uma pergunta do próprio aparelho quando ela toca no lacre, pedindo acesso ao movimento. Se ela não permitir, a página segue normal.</p>}
        </>
      )}
      <div className="ca-acoes">
        <button type="button" onClick={() => mudar(FUNDO_PADRAO)}>Voltar ao padrão</button>
      </div>
    </section>
  );
}

function Campo({ rotulo, valor, aoMudar, max, linhas, exemplo, ajuda }: {
  rotulo: string;
  valor: string;
  aoMudar: (v: string) => void;
  max: number;
  linhas?: number;
  exemplo?: string;
  ajuda?: string;
}) {
  const props = {
    value: valor,
    maxLength: max,
    placeholder: exemplo,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => aoMudar(e.target.value)
  };
  return (
    <label className="ca-campo">
      <span>{rotulo}{valor.length > max * 0.85 && <i>{valor.length}/{max}</i>}</span>
      {linhas ? <textarea rows={linhas} {...props} /> : <input type="text" autoComplete="off" {...props} />}
      {ajuda && <small>{ajuda}</small>}
    </label>
  );
}

function Campos({ b, mudar, pedirFoto, ocupado, minis }: {
  b: Bloco;
  mudar: (p: Partial<Bloco>) => void;
  pedirFoto: () => void;
  ocupado: boolean;
  minis: Record<string, string>;
}) {
  if (b.tipo === 'foto') {
    return (
      <>
        <Campo rotulo="Legenda embaixo da foto" valor={b.legenda} max={90} aoMudar={(legenda) => mudar({ legenda })} />
        <Campo rotulo="Texto quando ela ampliar a foto" valor={b.historia} max={3000} linhas={5} aoMudar={(historia) => mudar({ historia })} />
        <Campo rotulo="Data ou lugar (opcional)" valor={b.data} max={40} exemplo="Março de 2023, Paraty" aoMudar={(data) => mudar({ data })} />
        <fieldset className="ca-foco">
          <legend>Na polaroid, mostrar mais</legend>
          {(['topo', 'meio', 'base'] as const).map((f) => (
            <label key={f}>
              <input type="radio" name={`foco-${b.id}`} checked={b.foco === f} onChange={() => mudar({ foco: f })} />
              <span>{f === 'topo' ? 'o topo' : f === 'meio' ? 'o meio' : 'a base'}</span>
            </label>
          ))}
        </fieldset>
      </>
    );
  }
  if (b.tipo === 'texto') {
    return (
      <>
        <Campo rotulo="Frase grande (opcional)" valor={b.titulo} max={120} aoMudar={(titulo) => mudar({ titulo })} />
        <Campo rotulo="Texto" valor={b.texto} max={3000} linhas={6} aoMudar={(texto) => mudar({ texto })} />
      </>
    );
  }
  if (b.tipo === 'quiz') {
    const opcao = (i: number, p: Partial<(typeof b.opcoes)[number]>) => mudar({ opcoes: b.opcoes.map((o, k) => (k === i ? { ...o, ...p } : o)) });
    return (
      <>
        <Campo rotulo="Pergunta" valor={b.pergunta} max={200} exemplo="Quem disse eu te amo primeiro?" aoMudar={(pergunta) => mudar({ pergunta })} />
        {b.opcoes.map((o, i) => (
          <div key={i} className="ca-opcao">
            <Campo rotulo={`Resposta ${i + 1}`} valor={o.texto} max={100} aoMudar={(texto) => opcao(i, { texto })} />
            <Campo rotulo="O que aparece se ela escolher" valor={o.reacao} max={240} aoMudar={(reacao) => opcao(i, { reacao })} />
            <div className="ca-acoes">
              <label className="ca-marca">
                <input type="checkbox" checked={o.certa} onChange={(e) => opcao(i, { certa: e.target.checked })} />
                <span>Resposta certa</span>
              </label>
              {b.opcoes.length > 2 && <button type="button" onClick={() => mudar({ opcoes: b.opcoes.filter((_, k) => k !== i) })}>Tirar</button>}
            </div>
          </div>
        ))}
        {b.opcoes.length < 5 && <button type="button" onClick={() => mudar({ opcoes: [...b.opcoes, { texto: '', reacao: '', certa: false }] })}>Mais uma resposta</button>}
        <p className="ca-nota">Se nenhuma for marcada como certa, qualquer resposta vale.</p>
      </>
    );
  }
  if (b.tipo === 'raspadinha') {
    return (
      <>
        <Campo rotulo="Chamada em cima" valor={b.chamada} max={120} exemplo="Raspa aqui com o dedo" aoMudar={(chamada) => mudar({ chamada })} />
        <Campo rotulo="Recado escondido" valor={b.recado} max={300} linhas={3} aoMudar={(recado) => mudar({ recado })} />
        {b.foto && <img className="ca-previa" src={minis[b.foto.mini]} alt="Foto escondida na raspadinha" />}
        <div className="ca-acoes">
          <button type="button" disabled={ocupado} onClick={pedirFoto}>{ocupado ? 'Enviando…' : b.foto ? 'Trocar foto' : 'Esconder uma foto também'}</button>
          {b.foto && <button type="button" onClick={() => mudar({ foto: null })}>Tirar foto</button>}
        </div>
      </>
    );
  }
  return (
    <>
      <Campo rotulo="Título" valor={b.titulo} max={120} exemplo="Qual vai ser o nosso próximo date?" aoMudar={(titulo) => mudar({ titulo })} />
      {b.opcoes.map((o, i) => (
        <div key={i} className="ca-linha-opcao">
          <Campo rotulo={`Opção ${i + 1}`} valor={o} max={60} aoMudar={(v) => mudar({ opcoes: b.opcoes.map((x, k) => (k === i ? v : x)) })} />
          {b.opcoes.length > 2 && <button type="button" onClick={() => mudar({ opcoes: b.opcoes.filter((_, k) => k !== i) })}>Tirar</button>}
        </div>
      ))}
      {b.opcoes.length < 10 && <button type="button" onClick={() => mudar({ opcoes: [...b.opcoes, ''] })}>Mais uma opção</button>}
      <p className="ca-nota">Nomes curtos ficam melhor na roda. O nome completo aparece embaixo quando ela para.</p>
    </>
  );
}

function Inserir({ posicao, aberto, abrir, inserir, vazio }: {
  posicao: number;
  aberto: boolean;
  abrir: (p: number | null) => void;
  inserir: (t: TipoBloco, p: number) => void;
  vazio?: boolean;
}) {
  const conteudo = (
    <>
      <button type="button" className="ca-mais" aria-expanded={aberto} aria-label="Inserir algo aqui" onClick={() => abrir(aberto ? null : posicao)}>
        {vazio && !aberto ? '+ Começar' : aberto ? '×' : '+'}
      </button>
      {aberto && (
        <span className="ca-tipos">
          {(Object.keys(NOMES) as TipoBloco[]).map((t) => (
            <button key={t} type="button" onClick={() => inserir(t, posicao)}>{t === 'foto' ? 'Fotos' : NOMES[t]}</button>
          ))}
        </span>
      )}
    </>
  );
  return posicao === 0 ? <li className="ca-inserir">{conteudo}</li> : <div className="ca-inserir">{conteudo}</div>;
}

// Confirma no próprio botão: apagar foto apaga o arquivo também.
function Apagar({ aoApagar }: { aoApagar: () => void }) {
  const [certeza, setCerteza] = useState(false);
  useEffect(() => {
    if (!certeza) return;
    const t = setTimeout(() => setCerteza(false), 4000);
    return () => clearTimeout(t);
  }, [certeza]);
  return (
    <button type="button" className="ca-perigo" onClick={() => (certeza ? aoApagar() : setCerteza(true))}>
      {certeza ? 'Apagar de vez?' : 'Apagar'}
    </button>
  );
}
