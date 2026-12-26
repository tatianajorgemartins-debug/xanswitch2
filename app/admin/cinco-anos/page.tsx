import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { isAuthenticated } from '@/lib/auth';
import { fotosDe } from '@/lib/cincoAnos';
import { enderecoMusica, enderecosTemporarios, lerOuCriarCincoAnos } from '@/lib/cincoAnosDb';
import Editor from './Editor';
import './editor.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Editor', robots: { index: false, follow: false } };

export default async function CincoAnosAdminPage() {
  if (!(await isAuthenticated())) redirect('/admin/login');
  const dados = await lerOuCriarCincoAnos();
  // Sem as miniaturas ainda dá pra editar os textos.
  const minis = await enderecosTemporarios(fotosDe(dados.blocos).map((f) => f.mini)).catch((err) => {
    console.error('[cinco-anos] miniaturas:', err);
    return {};
  });
  const musica = await enderecoMusica(dados.musica?.path).catch(() => null);
  return <Editor inicial={dados} minisIniciais={minis} musicaInicial={musica} />;
}
