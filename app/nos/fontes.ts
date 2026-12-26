import localFont from 'next/font/local';

const titulo = localFont({ src: './fontes/titulo.woff2', variable: '--f-titulo', display: 'swap' });
const mao = localFont({ src: './fontes/mao.woff2', variable: '--f-mao', display: 'swap' });
const texto = localFont({
  src: [
    { path: './fontes/texto-400.woff2', weight: '400' },
    { path: './fontes/texto-700.woff2', weight: '700' }
  ],
  variable: '--f-texto',
  display: 'swap'
});

export const FONTES = `${titulo.variable} ${mao.variable} ${texto.variable}`;
