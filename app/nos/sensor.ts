// Inclinação do celular, de -1 a 1 em cada eixo, pra mover o paralax.
//
// O ponto neutro é o jeito que a pessoa está segurando o aparelho e se ajusta
// devagar: deitada na cama ou em pé, o efeito fica sempre centrado.
type Ouvinte = (x: number, y: number) => void;

const ouvintes = new Set<Ouvinte>();
const ALCANCE = 0.22; // em radianos: uns 13 graus já dão o efeito inteiro
let neutro: { x: number; y: number } | null = null;
let ultimo = { x: 0, y: 0 };

const limite = (n: number) => Math.max(-1, Math.min(1, n));

function leu(e: DeviceOrientationEvent) {
  if (e.beta === null || e.gamma === null) return;
  const b = (e.beta * Math.PI) / 180;
  const g = (e.gamma * Math.PI) / 180;
  // Pela direção da gravidade, e não pelos ângulos crus: eles dão saltos
  // quando o celular fica na vertical.
  let x = Math.cos(b) * Math.sin(g);
  let y = Math.atan2(Math.sin(b), Math.cos(b) * Math.cos(g));
  const giro = window.screen.orientation?.angle ?? 0;
  if (giro === 90) [x, y] = [Math.sin(b), -Math.asin(limite(Math.cos(b) * Math.sin(g)))];
  else if (giro === 270) [x, y] = [-Math.sin(b), Math.asin(limite(Math.cos(b) * Math.sin(g)))];

  if (!neutro) neutro = { x, y };
  const dx = x - neutro.x;
  const dy = Math.atan2(Math.sin(y - neutro.y), Math.cos(y - neutro.y));
  neutro.x += dx * 0.004;
  neutro.y += dy * 0.004;
  const novo = { x: limite(dx / ALCANCE), y: limite(dy / ALCANCE) };
  // Tremor da mão não precisa redesenhar a tela.
  if (Math.abs(novo.x - ultimo.x) + Math.abs(novo.y - ultimo.y) < 0.012) return;
  ultimo = novo;
  ouvintes.forEach((o) => o(novo.x, novo.y));
}

export function ouvirSensor(o: Ouvinte): () => void {
  if (!ouvintes.size) window.addEventListener('deviceorientation', leu);
  ouvintes.add(o);
  o(ultimo.x, ultimo.y);
  return () => {
    ouvintes.delete(o);
    if (!ouvintes.size) window.removeEventListener('deviceorientation', leu);
  };
}

// iPhone: o Safari só libera o sensor depois de perguntar, e a pergunta só
// pode sair de dentro de um toque. Nos outros aparelhos não faz nada.
export async function pedirSensor(): Promise<void> {
  const evento = (window as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
  if (typeof evento?.requestPermission !== 'function') return;
  try {
    if ((await evento.requestPermission()) === 'granted' && ouvintes.size) {
      window.removeEventListener('deviceorientation', leu);
      window.addEventListener('deviceorientation', leu);
    }
  } catch {
    // negou ou o aparelho não tem: segue só com a rolagem
  }
}
