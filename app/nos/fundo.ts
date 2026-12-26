// O fundo com a foto do momento: desfocada, escurecida e com filtro roxo.
// Usado na página dela, na foto ampliada e na prévia do editor.
import type { Fundo } from '@/lib/cincoAnos';

// Desfoca o próprio canvas: média da imagem com cópias deslocadas, nos dois
// eixos, duas vezes (fica bem perto de um desfoque gaussiano).
function desfocar(g: CanvasRenderingContext2D, w: number, h: number, sigma: number) {
  const raio = Math.max(1, Math.round(sigma * 1.22 - 0.5));
  const copia = document.createElement('canvas');
  copia.width = w;
  copia.height = h;
  const gc = copia.getContext('2d');
  if (!gc) return;
  for (let vez = 0; vez < 4; vez++) {
    gc.globalAlpha = 1;
    gc.drawImage(g.canvas, 0, 0);
    let n = 1;
    for (let d = 1; d <= raio; d++) {
      for (const s of [d, -d]) {
        n++;
        g.globalAlpha = 1 / n;
        g.drawImage(copia, vez % 2 ? 0 : s, vez % 2 ? s : 0);
      }
    }
  }
  g.globalAlpha = 1;
}

// Pinta a foto num canvas pequeno, já desfocada, roxa e escurecida, e o CSS só
// estica. É feito uma vez por foto: um filtro de desfoque do CSS seria refeito
// a cada quadro do paralax e travaria a rolagem no celular.
export function pintarFundo(canvas: HTMLCanvasElement, img: HTMLImageElement, f: Fundo, largura: number, altura: number) {
  const k = Math.max(1, Math.min(12, f.desfoque / 4));
  const w = Math.max(1, Math.ceil(largura / k));
  const h = Math.max(1, Math.ceil(altura / k));
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g || !img.naturalWidth) return;
  const e = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const iw = img.naturalWidth * e;
  const ih = img.naturalHeight * e;
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, (w - iw) / 2, (h - ih) / 2, iw, ih);
  if (f.desfoque) desfocar(g, w, h, f.desfoque / k);
  // "color" troca a cor pelo roxo e preserva as luzes e sombras da foto.
  g.globalCompositeOperation = 'color';
  g.globalAlpha = f.roxo / 100;
  g.fillStyle = '#7434c4';
  g.fillRect(0, 0, w, h);
  // Foto muito clara ficaria acinzentada: o segundo passe puxa pro roxo.
  g.globalCompositeOperation = 'multiply';
  g.globalAlpha = (f.roxo / 100) * 0.75;
  g.fillStyle = '#9a62dc';
  g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = f.escuro / 100;
  g.fillStyle = '#16052e';
  g.fillRect(0, 0, w, h);
  g.globalAlpha = 1;
  canvas.style.cssText = `position:absolute;top:0;left:0;width:${w}px;height:${h}px;transform-origin:0 0;transform:scale(${k})`;
}

type Camada = { el: HTMLDivElement; indice: number };

// Troca de foto com fusão suave. Cada camada guarda de qual foto veio, pra
// que o paralax acompanhe a posição dela na tela.
export function criarFundo(caixa: HTMLElement, f: Fundo) {
  let atual = -1;
  let camadas: Camada[] = [];
  let vivo = true;

  function mostrar(indice: number, src: string) {
    if (indice === atual) return;
    atual = indice;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (!vivo || atual !== indice) return;
      const el = document.createElement('div');
      el.className = 'nos-fundo-camada';
      const c = document.createElement('canvas');
      el.appendChild(c);
      caixa.appendChild(el);
      pintarFundo(c, img, f, el.offsetWidth, el.offsetHeight);
      const nova = { el, indice };
      const velhas = camadas;
      camadas = [...velhas, nova];
      void el.offsetWidth; // garante que a transição comece do zero
      el.classList.add('is-visivel');
      setTimeout(() => {
        velhas.forEach((v) => v.el.remove());
        camadas = camadas.filter((x) => !velhas.includes(x));
      }, 1000);
    };
    img.src = src;
  }

  return {
    mostrar,
    camadas: () => camadas,
    fim() {
      vivo = false;
      camadas.forEach((c) => c.el.remove());
      camadas = [];
    }
  };
}
