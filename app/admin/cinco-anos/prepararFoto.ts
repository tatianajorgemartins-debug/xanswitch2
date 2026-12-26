// Prepara a foto no próprio aparelho antes de enviar: vira de pé, reduz e
// comprime em dois tamanhos (o da polaroid e o da foto ampliada).

async function carregar(arquivo: File): Promise<{ img: CanvasImageSource; w: number; h: number; soltar: () => void }> {
  try {
    const b = await createImageBitmap(arquivo, { imageOrientation: 'from-image' });
    return { img: b, w: b.width, h: b.height, soltar: () => b.close() };
  } catch {
    // Safari antigo: a <img> já respeita a orientação da foto.
    const url = URL.createObjectURL(arquivo);
    const img = new Image();
    try {
      await new Promise((ok, falha) => {
        img.onload = ok;
        img.onerror = falha;
        img.src = url;
      });
    } catch {
      URL.revokeObjectURL(url);
      throw new Error(`"${arquivo.name}" não abriu aqui. Se for HEIC (iPhone), envie pelo próprio iPhone ou converta pra JPG.`);
    }
    return { img, w: img.naturalWidth, h: img.naturalHeight, soltar: () => URL.revokeObjectURL(url) };
  }
}

async function exportar(img: CanvasImageSource, w: number, h: number, maior: number, tipo: string) {
  const e = Math.min(1, maior / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * e);
  c.height = Math.round(h * e);
  const g = c.getContext('2d');
  if (!g) throw new Error('Este navegador não consegue preparar a foto.');
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, tipo, 0.84));
  const tam = { w: c.width, h: c.height };
  c.width = c.height = 0; // devolve a memória (iPhone tem limite de canvas)
  if (!blob) throw new Error('Não deu pra preparar a foto.');
  return { blob, ...tam };
}

export async function prepararFoto(arquivo: File) {
  const { img, w, h, soltar } = await carregar(arquivo);
  try {
    let tipo = 'image/webp';
    let mini = await exportar(img, w, h, 900, tipo);
    // O Safari não exporta WebP e devolve PNG, que é enorme: usa JPEG.
    if (mini.blob.type !== 'image/webp') {
      tipo = 'image/jpeg';
      mini = await exportar(img, w, h, 900, tipo);
    }
    const grande = await exportar(img, w, h, 2000, tipo);
    return { mini: mini.blob, grande: grande.blob, w: grande.w, h: grande.h, tipo, ext: tipo === 'image/webp' ? ('webp' as const) : ('jpg' as const) };
  } finally {
    soltar();
  }
}
