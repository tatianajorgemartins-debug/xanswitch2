'use client';

// Modal de compra: abre por cima da página quando um jogo é clicado no
// catálogo (veja CatalogClient.tsx, estado `selectedItem`). Tem 4 telas
// internas ("etapas"), controladas pelo estado `step` abaixo — nenhuma delas
// muda a URL ou recarrega a página, é tudo trocar o que aparece dentro
// deste mesmo componente.
//
// IMPORTANTE (segurança contra fraude): este modal NUNCA mostra nem envia o
// código do jogo. Ele só gera o Pix e, depois que o cliente diz que pagou,
// salva o pedido e te avisa automaticamente (e-mail + WhatsApp — veja
// lib/notifications.ts). A conferência de que a conta do cliente está
// pronta pra resgatar o código — e o envio do código em si — continua 100%
// manual, feita por você.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { User } from '@supabase/supabase-js';
import type { Item } from './CatalogClient';
import type { Platform, GameType } from '@/lib/db';
import { getContrastColor } from '@/lib/color';
import { generatePixPayload, type PixPayload } from '@/lib/pix';
import { isValidEmail, normalizeWhatsApp, DELIVERY_WHATSAPP_COOKIE, REFERRAL_SOURCES } from '@/lib/validation';
import { signUp, signIn, translateAuthError, getAccessToken } from '@/lib/wishlist';
import { CollectibleCard, DownloadCardButton } from './CollectibleCard';
import { confirmOrderAction, confirmCreditOrderAction } from './orderActions';
import { startPixPaymentAction, getSplitStatusAction } from './mercadoPagoActions';
import { SplitPaymentStep, readSplitPix, forgetSplitPix, type SplitResume } from './SplitPaymentStep';
import { usePixPaymentStatus, PixAutoStatus } from './PixAutoConfirm';
import { CardPaymentStep } from './CardPaymentStep';
import { MAX_INSTALLMENTS, installmentsLabel } from '@/lib/installments';
import { confirmWithTimeout } from '@/lib/confirmWithTimeout';
import { XanLoader, useContentLoader, useStepLoader } from './XanLoader';
import { getGameDiscountOfferAction, redeemDiscountAction, type GameDiscountOffer } from './cardActions';
import { fallbackToOriginal, IMAGE_SIZES, imageSrcSet } from '@/lib/imageVariants';

type Step = 1 | 2 | 3 | 4;
// 'pix+cartao': parte no Pix, parte no cartão (SplitPaymentStep.tsx).
type PaymentMethod = 'pix' | 'credito' | 'pix+cartao';

// Cartão pelo Mercado Pago, dentro do site (CardPaymentStep.tsx): com a
// chave pública configurada, todo jogo oferece "Crédito parcelado" e o link
// externo por jogo (creditPaymentUrl) deixa de ser usado.
const MP_CARD_ENABLED = Boolean(process.env.NEXT_PUBLIC_MP_PUBLIC_KEY);

export default function PurchaseModal({
  item,
  user,
  onClose,
  onViewCollection
}: {
  item: Item;
  user: User | null;
  onClose: () => void;
  onViewCollection: () => void;
}) {
  const [step, setStep] = useState<Step>(1);

  // Qual forma de pagamento foi escolhida na etapa 1 — define o que a
  // etapa 3 mostra (Pix com QR Code, ou o link externo de crédito
  // parcelado). Os dois caminhos passam pela mesma etapa de e-mail/conta
  // (etapa 2) e os dois premiam o card colecionável no final.
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('pix');

  // Pix + cartão começado antes, com o Pix já pago e o cartão não: oferece
  // continuar direto no cartão (ver SplitPaymentStep.tsx).
  const [splitResume, setSplitResume] = useState<SplitResume | null>(null);
  useEffect(() => {
    const saved = readSplitPix(item.id);
    if (!saved) return;
    let cancelled = false;
    getSplitStatusAction(saved.pixId, item.id)
      .then((result) => {
        if (cancelled) return;
        if (result.status === 'paid') {
          setEmail(saved.email);
          setSplitResume({ pixId: saved.pixId, pixPart: result.pixPart, cardPart: result.cardPart });
        } else {
          forgetSplitPix(item.id);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [item.id]);

  // A única confirmação exigida antes do pagamento: a conta precisa estar
  // com saldo zerado (Brasil e Japão), senão o resgate do código não
  // funciona do lado do cliente.
  const [checked, setChecked] = useState(false);

  // E-mail pra onde o código vai depois da confirmação — coletado ANTES do
  // Pix aparecer, pra já ir junto no pedido salvo no banco.
  const [email, setEmail] = useState('');

  // "Como você conheceu a loja?" — obrigatório, na tela do e-mail, antes do
  // pagamento (ver StepChecklistAndEmail e ReferralSourcePicker).
  const [referralSource, setReferralSource] = useState<string | null>(null);

  const [pix, setPix] = useState<PixPayload | null>(null);
  const [pixError, setPixError] = useState<string | null>(null);
  // Id da cobrança no Mercado Pago quando o Pix é automático (ver
  // app/mercadoPagoActions.ts) — null no Pix de sempre, com "Já paguei".
  const [mpPaymentId, setMpPaymentId] = useState<string | null>(null);
  // Valor cobrado de fato no Pix do Mercado Pago (com a taxa repassada, se
  // configurada no admin — ver lib/paymentFees.ts) e a taxa, pro aviso.
  const [mpPixCharge, setMpPixCharge] = useState<{ amount: number; feePercent: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  // Desconto de fidelidade — resolvido logo na etapa 1 (página do jogo),
  // pra já aparecer "didático e fácil de usar": se o cliente já tem pontos
  // suficientes (ou um crédito pronto de uma troca anterior), a oferta já
  // aparece ali, com o preço final em destaque, em vez de ficar escondida
  // dentro de "Minha coleção". `discountResolved` trava a geração do Pix
  // até a gente saber com certeza se tem desconto ou não, pra nunca mostrar
  // um QR Code com o valor errado.
  const [discountResolved, setDiscountResolved] = useState(!item.discountEligible);
  const [discountOffer, setDiscountOffer] = useState<GameDiscountOffer | null>(null);
  // Valor já garantido pra essa compra — vem tanto de um crédito que já
  // existia (aplicado automaticamente) quanto de um resgate feito na hora,
  // direto nessa página (ver handleRedeemDiscount mais abaixo).
  const [appliedDiscountAmount, setAppliedDiscountAmount] = useState(0);
  // Deixa a pessoa "guardar" o desconto pra usar depois, em vez de usar
  // agora — não desfaz o resgate (o crédito continua existindo pro
  // cliente), só não aplica nessa compra específica.
  const [discountOptedOut, setDiscountOptedOut] = useState(false);
  const [redeemingDiscount, setRedeemingDiscount] = useState(false);
  const [redeemError, setRedeemError] = useState<string | null>(null);

  // Índice da captura de tela aberta em tela cheia (a "lightbox"), ou null
  // se nenhuma estiver aberta. Fica aqui em cima (não dentro do StepSummary)
  // porque o Esc precisa saber se é pra fechar só a lightbox ou o modal
  // inteiro — ver o useEffect logo abaixo.
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  // Evita gerar o Pix mais de uma vez para o mesmo modal, mesmo que o efeito
  // abaixo rode duas vezes em desenvolvimento (o React faz isso de
  // propósito em StrictMode, só pra achar bugs — refs não são resetadas
  // nesse processo, então essa trava funciona certinho).
  const startedRef = useRef(false);

  // A página do jogo só aparece quando os pontos/desconto e a capa já
  // chegaram — até lá fica a tela de carregamento (no máximo uns segundos).
  const modalRef = useRef<HTMLDivElement>(null);
  const content = useContentLoader(modalRef, discountResolved);

  // O pagamento também só aparece pronto: no Pix, com o QR Code gerado; no
  // cartão, com o formulário do Mercado Pago carregado (CardPaymentStep
  // avisa por onReadyChange). Cada vez que a pessoa entra no pagamento, a
  // tela de carregamento do site cobre até lá.
  const [cardStepReady, setCardStepReady] = useState(false);
  const paymentDataReady =
    paymentMethod === 'pix'
      ? pix !== null || pixError !== null
      : paymentMethod === 'pix+cartao' || MP_CARD_ENABLED
        ? cardStepReady
        : true;
  const payment = useStepLoader(modalRef, step === 3, paymentDataReady);
  const loader = content.phase !== 'hidden' ? content : payment;

  // Fecha o modal com a tecla Esc, como qualquer modal "de verdade" do
  // navegador — mas se a lightbox de capturas de tela estiver aberta, o
  // primeiro Esc fecha só ela, não o modal inteiro por trás.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      if (lightboxIndex !== null) {
        setLightboxIndex(null);
      } else {
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, lightboxIndex]);

  // Trava o scroll da página de fundo enquanto o modal está aberto, senão
  // dá pra rolar o catálogo "por trás" dele, o que é estranho no celular.
  useEffect(() => {
    const original = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = original;
    };
  }, []);

  // Assim que o modal abre (etapa 1, a "página" do jogo), já busca se esse
  // cliente tem desconto de fidelidade pra usar aqui — só se o jogo aceitar
  // desconto (marcado no admin). Roda uma vez só, pro mesmo jogo.
  useEffect(() => {
    if (!item.discountEligible) return;
    let cancelled = false;
    getAccessToken()
      .then((token) => (token ? getGameDiscountOfferAction(token) : null))
      .then((result) => {
        if (cancelled) return;
        if (result) {
          setDiscountOffer(result);
          if (result.ok && result.hasAvailableCredit) {
            setAppliedDiscountAmount(result.availableAmount);
          }
        }
        setDiscountResolved(true);
      })
      .catch(() => {
        if (!cancelled) setDiscountResolved(true);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, item.discountEligible]);

  // Resgata um desconto NOVO (o cliente já tem pontos suficientes) direto
  // da página do jogo e já aplica nessa compra — ver GameDiscountBanner
  // dentro de StepSummary, mais abaixo.
  async function handleRedeemDiscount() {
    setRedeemingDiscount(true);
    setRedeemError(null);
    try {
      const token = await getAccessToken();
      if (!token) throw new Error('Sessão expirada — entre de novo na sua conta.');
      const result = await redeemDiscountAction(token);
      if (result.ok) {
        setAppliedDiscountAmount(result.amount);
        setDiscountOptedOut(false);
        setDiscountOffer((prev) => (prev ? { ...prev, hasAvailableCredit: true, availableAmount: result.amount } : prev));
      } else {
        setRedeemError(result.error);
      }
    } catch (err) {
      setRedeemError(err instanceof Error ? err.message : 'Não foi possível resgatar agora.');
    } finally {
      setRedeemingDiscount(false);
    }
  }

  // Só conta como aplicado se for pagamento por Pix — no crédito parcelado
  // o pagamento acontece inteiramente num link externo, sem como ajustar o
  // valor cobrado por lá (ver StepCreditPayment).
  const discountApplied = paymentMethod === 'pix' && appliedDiscountAmount > 0 && !discountOptedOut;
  const effectivePrice = discountApplied ? Math.max(0, item.price - appliedDiscountAmount) : item.price;

  // Ao entrar na etapa 3 (pagamento), já com o valor final decidido, gera o
  // Pix: pelo Mercado Pago quando ele está configurado (o servidor calcula
  // o valor e a confirmação é automática), senão o Pix de sempre, gerado
  // aqui no navegador (lib/pix.ts), com o "Já paguei".
  useEffect(() => {
    if (step !== 3 || paymentMethod !== 'pix' || !discountResolved || startedRef.current) return;
    startedRef.current = true;

    (async () => {
      const accessToken = discountApplied ? await getAccessToken() : null;
      const result = await startPixPaymentAction(item.id, user?.email ?? email, discountApplied, accessToken, item.offerToken ?? null, referralSource);
      if (result.mode === 'mercadopago') {
        setMpPaymentId(result.paymentId);
        setMpPixCharge({ amount: result.amount, feePercent: result.feePercent });
        setPix({ brCode: result.brCode, qrCodeImage: result.qrCodeImage });
      } else if (result.mode === 'error') {
        setPixError(result.error);
      } else {
        setPix(await generatePixPayload(effectivePrice, item.name));
      }
    })().catch((err: unknown) => setPixError(pixThrownError(err)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, paymentMethod, discountResolved, effectivePrice, item]);

  // Pix do Mercado Pago expirou: volta pra etapa anterior e deixa gerar um
  // novo na próxima vez que a pessoa entrar no pagamento.
  function handlePixExpiredBack() {
    startedRef.current = false;
    setPix(null);
    setPixError(null);
    setMpPaymentId(null);
    setMpPixCharge(null);
    setStep(2);
  }

  function handleCopy() {
    if (!pix) return;
    navigator.clipboard
      .writeText(pix.brCode)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2500);
      })
      .catch(() => {
        // Alguns navegadores/contextos bloqueiam a área de transferência
        // (ex: sem permissão, ou site aberto fora de HTTPS). Nesse caso o
        // campo de texto já está selecionado (veja onFocus no <input>), então
        // a pessoa ainda consegue copiar manualmente com Ctrl+C.
        setCopyFailed(true);
        setTimeout(() => setCopyFailed(false), 4000);
      });
  }

  const priceLabel = item.price.toFixed(2).replace('.', ',');

  return (
    // Clicar no fundo escurecido fecha o modal; clicar dentro da caixa não
    // (por isso o stopPropagation lá dentro) — é o comportamento padrão que
    // qualquer usuário já espera de um modal.
    <div
      className={`purchase-modal-overlay${content.ready && payment.ready ? '' : ' is-content-loading'}`}
      onClick={onClose}
    >
      <XanLoader progress={loader.progress} phase={loader.phase} variant="modal" />
      <div
        ref={modalRef}
        className={`purchase-modal${step === 1 ? ' is-product-step' : ''}${step === 3 ? ' is-payment-step' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={`Comprar ${item.name}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="purchase-modal-header">
          <span className="purchase-modal-title">
            {step === 1
              ? item.name
              : step === 4
                ? 'Pedido confirmado'
                : paymentMethod === 'pix'
                  ? 'Pagamento via Pix'
                  : paymentMethod === 'pix+cartao'
                    ? 'Pix + cartão'
                    : 'Pagamento no cartão'}
          </span>
          <button type="button" className="purchase-modal-close" onClick={onClose} aria-label="Fechar">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" width={18} height={18}>
              <path d="M5 5l14 14M19 5L5 19" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="purchase-modal-body">
          {step === 1 && (
            <StepSummary
              item={item}
              priceLabel={priceLabel}
              discountResolved={discountResolved}
              discountOffer={discountOffer}
              appliedDiscountAmount={appliedDiscountAmount}
              discountOptedOut={discountOptedOut}
              redeemingDiscount={redeemingDiscount}
              redeemError={redeemError}
              onRedeemDiscount={handleRedeemDiscount}
              onToggleDiscountOptOut={() => setDiscountOptedOut((v) => !v)}
              onNext={(method) => {
                setPaymentMethod(method);
                setStep(2);
              }}
              splitResume={splitResume}
              onResumeSplit={() => {
                setPaymentMethod('pix+cartao');
                setStep(3);
              }}
              onOpenScreenshot={setLightboxIndex}
            />
          )}

          {(step === 2 || step === 3) && (
            <OrderSummary
              item={item}
              paymentMethod={paymentMethod}
              pixPriceLabel={(mpPixCharge?.amount ?? effectivePrice).toFixed(2).replace('.', ',')}
            />
          )}

          {step === 2 && (
            <StepChecklistAndEmail
              checked={checked}
              onChangeChecked={setChecked}
              email={email}
              setEmail={setEmail}
              user={user}
              referralSource={referralSource}
              setReferralSource={setReferralSource}
              onBack={() => setStep(1)}
              onNext={() => setStep(3)}
            />
          )}

          {step === 3 && paymentMethod === 'pix' && (
            <StepPayment
              gameId={item.id}
              gameName={item.name}
              price={item.price}
              priceLabel={(mpPixCharge?.amount ?? effectivePrice).toFixed(2).replace('.', ',')}
              pixFeePercent={mpPixCharge?.feePercent ?? 0}
              email={user?.email ?? email}
              referralSource={referralSource}
              setReferralSource={setReferralSource}
              applyDiscount={discountApplied}
              mpPaymentId={mpPaymentId}
              onExpiredBack={handlePixExpiredBack}
              pix={pix}
              pixError={pixError}
              copied={copied}
              copyFailed={copyFailed}
              onCopy={handleCopy}
              onBack={() => setStep(2)}
              onConfirmed={() => setStep(4)}
            />
          )}

          {step === 3 && paymentMethod === 'pix+cartao' && (
            <SplitPaymentStep
              gameId={item.id}
              price={item.price}
              email={user?.email ?? email}
              loggedIn={Boolean(user)}
              offerToken={item.offerToken ?? null}
              resume={splitResume}
              onReadyChange={setCardStepReady}
              referralSource={referralSource}
              setReferralSource={setReferralSource}
              onBack={() => setStep(splitResume ? 1 : 2)}
              onConfirmed={() => {
                setSplitResume(null);
                setStep(4);
              }}
            />
          )}

          {step === 3 && paymentMethod === 'credito' && MP_CARD_ENABLED && (
            <CardPaymentStep
              gameId={item.id}
              email={user?.email ?? email}
              loggedIn={Boolean(user)}
              offerToken={item.offerToken ?? null}
              onReadyChange={setCardStepReady}
              referralSource={referralSource}
              setReferralSource={setReferralSource}
              onBack={() => setStep(2)}
              onConfirmed={() => setStep(4)}
            />
          )}

          {step === 3 && paymentMethod === 'credito' && !MP_CARD_ENABLED && (
            <StepCreditPayment
              gameId={item.id}
              gameName={item.name}
              price={item.price}
              priceLabel={priceLabel}
              email={user?.email ?? email}
              creditPaymentUrl={item.creditPaymentUrl}
              referralSource={referralSource}
              setReferralSource={setReferralSource}
              onBack={() => setStep(2)}
              onConfirmed={() => setStep(4)}
            />
          )}

          {step === 4 && (
            <StepCardReveal
              gameName={item.name}
              imageUrl={item.imageUrl}
              points={item.cardPoints}
              paymentMethod={paymentMethod}
              paidOnline={mpPaymentId !== null || paymentMethod === 'pix+cartao' || (paymentMethod === 'credito' && MP_CARD_ENABLED)}
              accountEmail={user ? null : email}
              onViewCollection={onViewCollection}
              onClose={onClose}
            />
          )}
        </div>
      </div>

      {lightboxIndex !== null && (
        <Lightbox
          screenshots={item.screenshots}
          index={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onNavigate={setLightboxIndex}
        />
      )}
    </div>
  );
}

// Nomes de exibição pra plataforma e tipo de jogo, pra montar a "ficha
// técnica" (Plataforma / Tipo / Formato) — mesma ideia das etiquetas que já
// existem no card do catálogo, só que por extenso aqui, que tem mais espaço.
const PLATFORM_LABEL: Record<Platform, string> = {
  switch1: 'Nintendo Switch',
  switch2: 'Nintendo Switch 2',
  both: 'Switch 1 e 2'
};
const GAME_TYPE_LABEL: Record<GameType, string> = {
  base: 'Jogo base',
  dlc: 'DLC',
  update: 'Atualização'
};

// Etapa 1 — resumo do jogo, no estilo de uma página de produto de loja:
// capa grande com faixa de destaque, galeria de fotos, título, preço e uma
// "ficha técnica" curta, antes da descrição e do botão de compra. Tudo isso
// já vem pronto do catálogo — nada é buscado de novo aqui.
function StepSummary({
  item,
  priceLabel,
  discountResolved,
  discountOffer,
  appliedDiscountAmount,
  discountOptedOut,
  redeemingDiscount,
  redeemError,
  onRedeemDiscount,
  onToggleDiscountOptOut,
  onNext,
  splitResume,
  onResumeSplit,
  onOpenScreenshot
}: {
  item: Item;
  priceLabel: string;
  discountResolved: boolean;
  discountOffer: GameDiscountOffer | null;
  appliedDiscountAmount: number;
  discountOptedOut: boolean;
  redeemingDiscount: boolean;
  redeemError: string | null;
  onRedeemDiscount: () => void;
  onToggleDiscountOptOut: () => void;
  onNext: (method: PaymentMethod) => void;
  splitResume: SplitResume | null;
  onResumeSplit: () => void;
  onOpenScreenshot: (index: number) => void;
}) {
  const galleryRef = useRef<HTMLDivElement>(null);
  const [shareCopied, setShareCopied] = useState(false);

  // As setinhas da galeria só rolam a tira de miniaturas — a largura de uma
  // miniatura + o espaçamento entre elas, então cada clique anda "uma foto"
  // por vez, tanto faz o tamanho da tela.
  function scrollGallery(direction: 1 | -1) {
    galleryRef.current?.scrollBy({ left: direction * 124, behavior: 'smooth' });
  }

  // Cada jogo tem um link próprio (/jogo/<id>) que já abre direto nessa
  // mesma tela — é o que dá pra compartilhar nas redes sociais e mostrar
  // uma prévia com a capa e o nome do jogo (ver generateMetadata em
  // app/jogo/[id]/page.tsx). No celular, usa o menu de compartilhar nativo
  // quando disponível; senão, copia o link (mesmo padrão do "Copiar" do
  // Pix, mais abaixo no modal).
  async function handleShare() {
    const url = `${window.location.origin}/jogo/${item.id}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: item.name, text: `Dá uma olhada em ${item.name} na XAN Switch!`, url });
      } catch {
        // Cancelar o compartilhamento não é um erro — só não faz nada.
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2500);
    } catch {
      // Sem clipboard disponível, não tem fallback silencioso melhor do
      // que simplesmente não fazer nada.
    }
  }

  return (
    // Em telas largas isso vira duas colunas (foto/galeria de um lado,
    // informações do outro — como numa página de produto de loja de
    // verdade); no celular, uma coluna só, tudo empilhado na mesma ordem.
    <div className="product-layout">
      <div className="product-media">
        <div className="product-hero-cover">
          {item.hasBadge && (
            <div
              className="product-hero-ribbon"
              style={{ background: item.badgeColor, color: getContrastColor(item.badgeColor) }}
            >
              {item.badgeText}
            </div>
          )}
          {item.imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={item.imageUrl}
              srcSet={imageSrcSet(item.imageUrl)}
              sizes={IMAGE_SIZES.modalCover}
              onError={fallbackToOriginal}
              alt={item.name}
            />
          )}
        </div>

        {item.screenshots.length > 0 && (
          <div className="product-gallery-row">
            <button
              type="button"
              className="product-gallery-arrow"
              onClick={() => scrollGallery(-1)}
              aria-label="Rolar capturas de tela pra esquerda"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" width={14} height={14}>
                <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            <div className="purchase-gallery" ref={galleryRef}>
              {item.screenshots.map((url, i) => (
                <button
                  key={url}
                  type="button"
                  className="purchase-gallery-thumb"
                  onClick={() => onOpenScreenshot(i)}
                  aria-label={`Ver captura de tela ${i + 1} em tamanho maior`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt="" loading="lazy" />
                </button>
              ))}
            </div>
            <button
              type="button"
              className="product-gallery-arrow"
              onClick={() => scrollGallery(1)}
              aria-label="Rolar capturas de tela pra direita"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" width={14} height={14}>
                <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
        )}
      </div>

      {/* A janela é montada em 3 blocos, nessa ordem de importância: o
          cabeçalho (nome, preço, parcelas), a compra (botões + card
          colecionável) e os detalhes (ficha técnica, "Sobre o jogo"). No
          tablet e no computador os botões ficam logo abaixo do preço (ver
          .product-layout em redesign.css); no celular, presos no pé da
          janela, com o preço junto, visíveis enquanto rola. */}
      <div className="product-info product-head">
        {item.franchise && <p className="product-eyebrow">{item.franchise}</p>}
        <h2 className="product-title">{item.name}</h2>
        <div className="product-price-row">
          {item.originalPriceLabel && <span className="product-price-old">R$ {item.originalPriceLabel}</span>}
          <span className="product-price">R$ {priceLabel}</span>
          {item.isOnSale && (
            <span
              className="product-sale-badge"
              style={item.eventTag ? { background: item.eventTag.color, color: getContrastColor(item.eventTag.color) } : undefined}
            >
              {item.eventTag?.text || 'PROMO'} -{item.salePercent}%
            </span>
          )}
        </div>
        <p className="product-installments">ou {installmentsLabel(item.price)}</p>

        {item.discountEligible && (
          <GameDiscountBanner
            price={item.price}
            discountResolved={discountResolved}
            discountOffer={discountOffer}
            appliedDiscountAmount={appliedDiscountAmount}
            discountOptedOut={discountOptedOut}
            redeeming={redeemingDiscount}
            redeemError={redeemError}
            onRedeem={onRedeemDiscount}
            onToggleOptOut={onToggleDiscountOptOut}
          />
        )}
      </div>

      <div className="product-buy">
        <div className="purchase-modal-actions">
          <p className="product-sticky-price" aria-hidden="true">
            R$ {priceLabel}
          </p>
          {item.offerToken && (
            <p className="offer-badge">🔒 Preço exclusivo do seu link</p>
          )}
          {splitResume && (
            <div className="split-resume" role="status">
              <p>
                Você já pagou <strong>R$ {splitResume.pixPart.toFixed(2).replace('.', ',')}</strong> no Pix deste jogo.
                Falta R$ {splitResume.cardPart.toFixed(2).replace('.', ',')} no cartão.
              </p>
              <button type="button" className="btn primary product-cta" onClick={onResumeSplit}>
                Continuar no cartão
              </button>
            </div>
          )}
          {item.creditPaymentUrl || MP_CARD_ENABLED ? (
            <>
              <p className="purchase-payment-choice-label">Como você quer pagar?</p>
              <div className="purchase-payment-choice">
                <button type="button" className="btn primary product-cta" onClick={() => onNext('pix')}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" width={17} height={17}>
                    <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  Pix à vista
                </button>
                <button type="button" className="btn credit product-cta" onClick={() => onNext('credito')}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" width={17} height={17}>
                    <rect x="1.5" y="5" width="21" height="14" rx="2.2" />
                    <path d="M1.5 10h21" strokeLinecap="round" />
                  </svg>
                  Crédito parcelado
                </button>
                {MP_CARD_ENABLED && (
                  <button type="button" className="btn ghost product-split-cta" onClick={() => onNext('pix+cartao')}>
                    Dividir entre Pix e cartão
                  </button>
                )}
              </div>
            </>
          ) : (
            <button type="button" className="btn primary product-cta" onClick={() => onNext('pix')}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" width={17} height={17}>
                <circle cx="9" cy="21" r="1.4" fill="currentColor" stroke="none" />
                <circle cx="18" cy="21" r="1.4" fill="currentColor" stroke="none" />
                <path d="M2.5 3h2.4l2.4 12.4a2 2 0 002 1.6h8.8a2 2 0 002-1.6L21.5 7H6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Comprar agora
            </button>
          )}
          <button type="button" className="btn ghost" onClick={handleShare}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" width={15} height={15}>
              <path d="M4 12v6a2 2 0 002 2h12a2 2 0 002-2v-6M16 6l-4-4-4 4M12 2v14" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {shareCopied ? 'Link copiado!' : 'Compartilhar este jogo'}
          </button>
        </div>

        <div className="purchase-card-teaser">
          <span className="purchase-card-teaser-icon" aria-hidden="true">
            🎴
          </span>
          <p>
            Ao comprar, você ganha o <strong>card colecionável</strong> de {item.name} + <strong>{item.cardPoints}
            {item.cardPoints === 1 ? ' ponto' : ' pontos'}</strong> pra trocar por desconto
          </p>
        </div>
      </div>

      <div className="product-info product-details">
        <div className="product-meta-grid">
          <div className="product-meta-chip">
            <p className="product-meta-chip-label">Plataforma</p>
            <p className="product-meta-chip-value">{PLATFORM_LABEL[item.platform]}</p>
          </div>
          <div className="product-meta-chip">
            <p className="product-meta-chip-label">Tipo</p>
            <p className="product-meta-chip-value">{GAME_TYPE_LABEL[item.gameType]}</p>
          </div>
          <div className="product-meta-chip">
            <p className="product-meta-chip-label">Formato</p>
            <p className="product-meta-chip-value">Código digital</p>
          </div>
        </div>

        {item.description && <GameDescription text={item.description} />}
      </div>
    </div>
  );
}

// "Sobre o jogo" cortado em ~4 linhas, com "Ler mais" — só aparece o botão
// quando o texto passa disso.
function GameDescription({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const textRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const el = textRef.current;
    if (el) setOverflowing(el.scrollHeight > el.clientHeight + 1);
  }, [text]);

  return (
    <div className="purchase-description">
      <p className="purchase-description-label">Sobre o jogo</p>
      <p ref={textRef} className={`purchase-description-text${expanded ? '' : ' is-clamped'}`}>
        {text}
      </p>
      {(overflowing || expanded) && (
        <button type="button" className="purchase-description-more" onClick={() => setExpanded((v) => !v)}>
          {expanded ? 'Ler menos' : 'Ler mais'}
        </button>
      )}
    </div>
  );
}

// Visualização ampliada de uma captura de tela, aberta por cima do próprio
// modal. Dá pra passar pra próxima/anterior sem fechar e reabrir.
function Lightbox({
  screenshots,
  index,
  onClose,
  onNavigate
}: {
  screenshots: string[];
  index: number;
  onClose: () => void;
  onNavigate: (index: number) => void;
}) {
  const hasMultiple = screenshots.length > 1;

  return (
    // stopPropagation aqui é o que impede um clique no fundo da lightbox de
    // "vazar" pro overlay do modal por trás e fechar tudo de uma vez.
    <div className="purchase-lightbox-overlay" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <button
        type="button"
        className="purchase-lightbox-close"
        onClick={(e) => { e.stopPropagation(); onClose(); }}
        aria-label="Fechar"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" width={18} height={18}>
          <path d="M5 5l14 14M19 5L5 19" strokeLinecap="round" />
        </svg>
      </button>

      {hasMultiple && (
        <button
          type="button"
          className="purchase-lightbox-nav prev"
          onClick={(e) => {
            e.stopPropagation();
            onNavigate((index - 1 + screenshots.length) % screenshots.length);
          }}
          aria-label="Captura de tela anterior"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" width={20} height={20}>
            <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      )}

      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={screenshots[index]} alt="" onClick={(e) => e.stopPropagation()} />

      {hasMultiple && (
        <button
          type="button"
          className="purchase-lightbox-nav next"
          onClick={(e) => {
            e.stopPropagation();
            onNavigate((index + 1) % screenshots.length);
          }}
          aria-label="Próxima captura de tela"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" width={20} height={20}>
            <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      )}
    </div>
  );
}

// Etapa 2 — a única confirmação exigida antes do pagamento (saldo zerado),
// o e-mail pra onde o código vai depois, e — se ainda não estiver logado —
// uma senha pra criar a conta na hora, onde os cards colecionáveis ficam
// guardados (ver seção "Gamificação" do README). Exportado porque a compra
// em lote da lista de desejos (BulkPurchaseModal) usa exatamente a mesma
// etapa, uma única vez pra todos os jogos selecionados, em vez de repetir
// por jogo — nesse caso `user` nunca vem nulo, porque só dá pra chegar
// nessa tela já logado (a lista de desejos exige login antes).
// Resumo do pedido no topo das etapas de e-mail e pagamento: capa pequena,
// nome, forma de pagamento e valor — pra pessoa nunca perder de vista o
// que está comprando. No cartão o valor final (com a taxa) só sai na
// etapa de pagamento, então aqui mostra as parcelas.
function OrderSummary({
  item,
  paymentMethod,
  pixPriceLabel
}: {
  item: Item;
  paymentMethod: PaymentMethod;
  pixPriceLabel: string;
}) {
  return (
    <div className="order-summary">
      {item.imageUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          className="order-summary-cover"
          src={item.imageUrl}
          srcSet={imageSrcSet(item.imageUrl)}
          sizes={IMAGE_SIZES.thumb}
          onError={fallbackToOriginal}
          alt={`Capa do jogo ${item.name}`}
        />
      )}
      <div className="order-summary-info">
        <span className="order-summary-name">{item.name}</span>
        <span className="order-summary-method">
          {paymentMethod === 'pix' ? 'Pix à vista' : paymentMethod === 'pix+cartao' ? 'Pix + cartão' : 'Cartão de crédito'}
        </span>
      </div>
      <span className="order-summary-price">
        {paymentMethod === 'pix'
          ? `R$ ${pixPriceLabel}`
          : paymentMethod === 'pix+cartao'
            ? `R$ ${item.price.toFixed(2).replace('.', ',')}`
            : `em até ${MAX_INSTALLMENTS}x`}
      </span>
    </div>
  );
}

// WhatsApp da etapa de e-mail ↔ cookie (ver lib/deliveryWhatsApp.ts).
// Vale por 1 dia: tempo de sobra pra terminar o pagamento, e sem ficar
// "grudado" em compras futuras de quem trocou de ideia.
function saveDeliveryWhatsApp(normalized: string | null) {
  try {
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = normalized
      ? `${DELIVERY_WHATSAPP_COOKIE}=${normalized}; Path=/; Max-Age=86400; SameSite=Lax${secure}`
      : `${DELIVERY_WHATSAPP_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
  } catch {
    // Sem cookie (navegador bloqueando): a chave só vai por e-mail.
  }
}

// Já preenche o campo com o número da última compra (se ainda estiver no
// cookie), pra quem compra de novo no mesmo dia não digitar outra vez.
function readSavedWhatsApp(): string {
  try {
    if (typeof document === 'undefined') return '';
    const match = document.cookie.match(new RegExp(`(?:^|; )${DELIVERY_WHATSAPP_COOKIE}=(\\d+)`));
    const digits = match?.[1] ?? '';
    return digits.startsWith('55') ? digits.slice(2) : digits;
  } catch {
    return '';
  }
}

export function StepChecklistAndEmail({
  checked,
  onChangeChecked,
  email,
  setEmail,
  user,
  referralSource,
  setReferralSource,
  onBack,
  onNext
}: {
  checked: boolean;
  onChangeChecked: (v: boolean) => void;
  email: string;
  setEmail: (v: string) => void;
  user: User | null;
  referralSource: string | null;
  setReferralSource: (v: string | null) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  // Só o e-mail antes de pagar: a senha (pra guardar card e pontos numa
  // conta) é oferecida depois, na tela do pedido confirmado (ver
  // CreateAccountOffer). Os pedidos ficam ligados ao e-mail, então quem
  // cria a conta depois com o mesmo e-mail encontra tudo lá.
  const [emailTouched, setEmailTouched] = useState(false);
  const [showBalanceHelp, setShowBalanceHelp] = useState(false);

  // WhatsApp opcional: preenchido, a chave do jogo vai pelo WhatsApp em vez
  // do e-mail. Vai pro servidor num cookie do próprio navegador (ver
  // lib/deliveryWhatsApp.ts), lido na hora em que o pedido é criado.
  const [whatsapp, setWhatsapp] = useState(() => readSavedWhatsApp());
  const [whatsappTouched, setWhatsappTouched] = useState(false);

  const emailValid = user ? true : isValidEmail(email);
  const showEmailError = !user && emailTouched && email.trim() !== '' && !emailValid;
  const whatsappValid = whatsapp.trim() === '' || normalizeWhatsApp(whatsapp) !== null;
  const showWhatsappError = whatsappTouched && !whatsappValid;
  const canContinue = checked && emailValid && whatsappValid && referralSource !== null;

  function handleContinue() {
    if (!canContinue) return;
    saveDeliveryWhatsApp(normalizeWhatsApp(whatsapp));
    onNext();
  }

  return (
    <>
      <div className="purchase-checklist">
        <label className="purchase-checklist-item">
          <input type="checkbox" checked={checked} onChange={(e) => onChangeChecked(e.target.checked)} />
          <span>Minha conta Nintendo está com saldo zerado (Brasil e Japão)</span>
          <button
            type="button"
            className="purchase-help-toggle"
            aria-expanded={showBalanceHelp}
            aria-controls="purchase-balance-help"
            aria-label="Por que o saldo precisa estar zerado?"
            onClick={(e) => {
              e.preventDefault();
              setShowBalanceHelp((v) => !v);
            }}
          >
            ?
          </button>
        </label>
        {showBalanceHelp && (
          <p id="purchase-balance-help" className="purchase-help-text">
            Os códigos são da eShop japonesa: pra resgatar, sua conta muda a região pra Japão por um momento (a gente
            manda o passo a passo). A Nintendo só deixa trocar a região com o saldo da eShop zerado — por isso confira
            antes de comprar.
          </p>
        )}
      </div>

      <p className="purchase-email-intro">
        É pra esse e-mail que enviaremos o código do jogo depois da confirmação do pagamento — ou pro seu WhatsApp, se
        você preferir e informar logo abaixo.
      </p>

      {user ? (
        <p className="purchase-account-status">
          Logado como <strong>{user.email}</strong> — seu card colecionável vai direto pra sua conta.
        </p>
      ) : (
        <>
          <label className="purchase-email-label" htmlFor="purchase-email-input">
            Seu e-mail
          </label>
          <input
            id="purchase-email-input"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="seuemail@exemplo.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onBlur={() => setEmailTouched(true)}
            aria-invalid={showEmailError}
            aria-describedby={showEmailError ? 'purchase-email-error' : undefined}
          />
          {showEmailError && (
            <p id="purchase-email-error" className="purchase-field-error" role="alert">
              Confira o e-mail — parece que falta alguma parte (ex.: nome@gmail.com).
            </p>
          )}
        </>
      )}

      <label className="purchase-email-label" htmlFor="purchase-whatsapp-input" style={{ marginTop: 16 }}>
        Seu WhatsApp (opcional)
      </label>
      <input
        id="purchase-whatsapp-input"
        type="text"
        inputMode="tel"
        autoComplete="tel-national"
        placeholder="(21) 99999-9999"
        value={whatsapp}
        onChange={(e) => setWhatsapp(e.target.value)}
        onBlur={() => setWhatsappTouched(true)}
        aria-invalid={showWhatsappError}
        aria-describedby={showWhatsappError ? 'purchase-whatsapp-error' : 'purchase-whatsapp-hint'}
      />
      {showWhatsappError ? (
        <p id="purchase-whatsapp-error" className="purchase-field-error" role="alert">
          Confira o número — coloque o DDD junto (ex.: (21) 99999-9999). Ou deixe em branco pra receber por e-mail.
        </p>
      ) : (
        <p id="purchase-whatsapp-hint" className="purchase-email-intro" style={{ margin: '6px 0 0' }}>
          Preencheu? O código chega pelo WhatsApp. Deixou em branco? Chega por e-mail.
        </p>
      )}

      <div style={{ marginTop: 18 }}>
        <ReferralSourcePicker value={referralSource} onChange={setReferralSource} />
        {checked && emailValid && whatsappValid && referralSource === null && (
          <p className="purchase-field-error" role="status">
            Marque como você conheceu a loja pra continuar.
          </p>
        )}
      </div>

      <div className="purchase-modal-actions" style={{ marginTop: 20 }}>
        <button type="button" className="btn primary" disabled={!canContinue} onClick={handleContinue}>
          Continuar para o pagamento
        </button>
        <button type="button" className="purchase-step-back" onClick={onBack}>
          ← Voltar
        </button>
      </div>
    </>
  );
}

// Na tela do pedido confirmado, pra quem comprou sem estar logado: cria a
// conta com o e-mail do pedido + uma senha, pra guardar o card e os pontos.
// Se o e-mail já tiver conta, entra nela com a senha digitada.
export function CreateAccountOffer({ email, points }: { email: string; points: number }) {
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState<'idle' | 'saving' | 'done' | 'confirm-email'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function handleCreate() {
    setStatus('saving');
    setError(null);
    try {
      const { confirmedImmediately } = await signUp(email.trim(), password);
      setStatus(confirmedImmediately ? 'done' : 'confirm-email');
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (message === 'User already registered') {
        try {
          await signIn(email.trim(), password);
          setStatus('done');
          return;
        } catch {
          setError('Esse e-mail já tem conta — digite a senha dela pra entrar.');
          setStatus('idle');
          return;
        }
      }
      setError(translateAuthError(message || 'Não foi possível criar a conta agora.'));
      setStatus('idle');
    }
  }

  if (status === 'done') {
    return <p className="create-account-done">✓ Pronto! Seu card e seus pontos estão guardados na sua conta.</p>;
  }
  if (status === 'confirm-email') {
    return (
      <p className="create-account-done">
        Quase lá: confirme a conta pelo link que mandamos pro seu e-mail — seu card e seus pontos já estão guardados.
      </p>
    );
  }

  return (
    <div className="create-account-offer">
      <p className="create-account-title">
        Crie uma senha pra guardar seu card colecionável e seus {points} {points === 1 ? 'ponto' : 'pontos'}
      </p>
      <p className="create-account-email">Conta: {email}</p>
      <div className="create-account-row">
        <input
          type="password"
          autoComplete="new-password"
          minLength={6}
          placeholder="Senha (pelo menos 6 caracteres)"
          aria-label="Senha (pelo menos 6 caracteres)"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={status === 'saving'}
        />
        <button
          type="button"
          className="btn primary"
          disabled={password.length < 6 || status === 'saving'}
          onClick={handleCreate}
        >
          {status === 'saving' ? 'Criando...' : 'Criar conta'}
        </button>
      </div>
      {error && <p className="purchase-field-error">{error}</p>}
    </div>
  );
}

const RESERVATION_SECONDS = 15 * 60; // 15 minutos — reforço psicológico, não trava nada de verdade (código digital não tem estoque físico limitado).

function formatCountdown(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// Timer visual de "pedido reservado" — puramente psicológico, pra estimular
// o pagamento rápido. Não bloqueia nada quando chega a zero (fica parado em
// 00:00): um código digital não tem estoque físico, então não existe
// "perder a reserva" de verdade. Reinicia sozinho se a pessoa recarregar a
// tela, porque o tempo vive só aqui, em memória do componente.
export function ReservationTimer() {
  const [secondsLeft, setSecondsLeft] = useState(RESERVATION_SECONDS);

  useEffect(() => {
    const id = setInterval(() => {
      setSecondsLeft((s) => Math.max(0, s - 1));
    }, 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="purchase-timer-box">
      <span aria-hidden="true">⏳</span>
      <span>
        Esse pedido fica reservado por <strong>{formatCountdown(secondsLeft)}</strong>
      </span>
    </div>
  );
}

// "Como você conheceu a loja?" — obrigatório, na tela do e-mail (ver
// StepChecklistAndEmail, usada também pelo BulkPurchaseModal): o botão de
// continuar só libera depois de marcar. A resposta vai junto do pedido e
// aparece pra você em /admin > Pedidos e Vendas.
export function ReferralSourcePicker({
  value,
  onChange
}: {
  value: string | null;
  onChange: (v: string | null) => void;
}) {
  return (
    <div className="purchase-referral">
      <p className="purchase-referral-label">Como você conheceu a XAN Switch?</p>
      <div className="purchase-referral-options">
        {REFERRAL_SOURCES.map((option) => (
          <label key={option} className="purchase-referral-item">
            <input type="radio" name="referralSource" checked={value === option} onChange={() => onChange(option)} />
            <span>{option}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

// Aparece na própria página do jogo (etapa 1), bem perto do preço — é o
// que resolve o problema de clientes que não conseguiam achar/usar o
// desconto de fidelidade escondido dentro de "Minha coleção". Mostra
// sempre o estado mais claro possível: se já tem um desconto pronto
// (aplicado na hora), se já pode resgatar um novo com os pontos que tem, ou
// quanto falta pra chegar lá — e sempre deixa claro que só vale pagando no
// Pix, já que no crédito parcelado o valor é fixado no link externo.
function GameDiscountBanner({
  price,
  discountResolved,
  discountOffer,
  appliedDiscountAmount,
  discountOptedOut,
  redeeming,
  redeemError,
  onRedeem,
  onToggleOptOut
}: {
  price: number;
  discountResolved: boolean;
  discountOffer: GameDiscountOffer | null;
  appliedDiscountAmount: number;
  discountOptedOut: boolean;
  redeeming: boolean;
  redeemError: string | null;
  onRedeem: () => void;
  onToggleOptOut: () => void;
}) {
  if (!discountResolved || !discountOffer) return null;

  const finalLabel = Math.max(0, price - appliedDiscountAmount).toFixed(2).replace('.', ',');
  const appliedLabel = appliedDiscountAmount.toFixed(2).replace('.', ',');

  // Não logado: não dá pra saber se tem pontos, mas vale explicar que o
  // recurso existe — é comum alguém nem saber que precisa entrar na conta
  // pra ver isso.
  if (!discountOffer.ok) {
    return (
      <div className="purchase-discount-banner">
        <span className="purchase-discount-banner-icon" aria-hidden="true">🎟️</span>
        <p>
          Esse jogo aceita desconto de fidelidade! Entre na sua conta (lá em cima) pra ver se você já tem pontos
          suficientes.
        </p>
      </div>
    );
  }

  if (appliedDiscountAmount > 0 && !discountOptedOut) {
    return (
      <div className="purchase-discount-banner is-applied">
        <span className="purchase-discount-banner-icon" aria-hidden="true">🎟️</span>
        <div>
          <p>
            Desconto de fidelidade aplicado! Pagando no Pix, esse jogo sai por <strong>R$ {finalLabel}</strong> em
            vez de R$ {price.toFixed(2).replace('.', ',')} (desconto de R$ {appliedLabel}).
          </p>
          <button type="button" className="purchase-discount-banner-link" onClick={onToggleOptOut}>
            Não usar esse desconto agora
          </button>
        </div>
      </div>
    );
  }

  if (appliedDiscountAmount > 0 && discountOptedOut) {
    return (
      <div className="purchase-discount-banner">
        <span className="purchase-discount-banner-icon" aria-hidden="true">🎟️</span>
        <div>
          <p>Você guardou seu desconto de R$ {appliedLabel} pra usar depois — ele continua disponível.</p>
          <button type="button" className="purchase-discount-banner-link" onClick={onToggleOptOut}>
            Usar nesse jogo agora
          </button>
        </div>
      </div>
    );
  }

  if (discountOffer.confirmedPoints >= discountOffer.pointsPerDiscount) {
    const discountLabel = discountOffer.discountAmount.toFixed(2).replace('.', ',');
    const newFinalLabel = Math.max(0, price - discountOffer.discountAmount).toFixed(2).replace('.', ',');
    return (
      <div className="purchase-discount-banner is-redeemable">
        <span className="purchase-discount-banner-icon" aria-hidden="true">🎟️</span>
        <div>
          <p>
            Você tem <strong>{discountOffer.confirmedPoints} pontos</strong>! Resgate R$ {discountLabel} de desconto
            nesse jogo agora — pagando no Pix, o preço cai pra <strong>R$ {newFinalLabel}</strong> em vez de R${' '}
            {price.toFixed(2).replace('.', ',')}.
          </p>
          <button type="button" className="btn credit" style={{ marginTop: 8 }} onClick={onRedeem} disabled={redeeming}>
            {redeeming ? 'Resgatando...' : 'Resgatar desconto agora'}
          </button>
          {redeemError && (
            <p style={{ color: '#ff8a8a', fontSize: 12.5, fontWeight: 600, marginTop: 8 }}>{redeemError}</p>
          )}
        </div>
      </div>
    );
  }

  // Ainda não tem pontos suficientes — mostra o progresso, pra deixar claro
  // que o sistema existe e como chegar lá (didático, em vez de escondido).
  return (
    <div className="purchase-discount-banner">
      <span className="purchase-discount-banner-icon" aria-hidden="true">🎴</span>
      <p>
        Você tem {discountOffer.confirmedPoints} de {discountOffer.pointsPerDiscount} pontos pra um desconto de
        fidelidade nesse jogo.
      </p>
    </div>
  );
}

// Etapa 4 — pagamento via Pix: QR Code de verdade (gerado no navegador, sem
// gateway de pagamento) + o texto "Pix Copia e Cola" com botão de copiar,
// timer de reserva e o botão que salva o pedido e dispara os avisos
// automáticos (ver confirmOrderAction em orderActions.ts).
function StepPayment({
  gameId,
  gameName,
  price,
  priceLabel,
  pixFeePercent,
  email,
  referralSource,
  setReferralSource,
  applyDiscount,
  mpPaymentId,
  onExpiredBack,
  pix,
  pixError,
  copied,
  copyFailed,
  onCopy,
  onBack,
  onConfirmed
}: {
  gameId: number;
  gameName: string;
  price: number;
  priceLabel: string;
  // Taxa do Pix repassada ao cliente (Mercado Pago) — 0 quando não há.
  pixFeePercent: number;
  email: string;
  referralSource: string | null;
  setReferralSource: (v: string | null) => void;
  applyDiscount: boolean;
  mpPaymentId: string | null;
  onExpiredBack: () => void;
  pix: PixPayload | null;
  pixError: string | null;
  copied: boolean;
  copyFailed: boolean;
  onCopy: () => void;
  onBack: () => void;
  onConfirmed: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const autoStatus = usePixPaymentStatus(mpPaymentId, referralSource, onConfirmed);

  async function handleConfirm() {
    setConfirming(true);
    setConfirmError(null);
    const result = await confirmWithTimeout(async () => {
      const accessToken = applyDiscount ? await getAccessToken() : null;
      return confirmOrderAction(gameId, gameName, price, email, referralSource, applyDiscount, accessToken);
    });
    if (result.ok) {
      onConfirmed();
    } else {
      setConfirmError(result.error);
      setConfirming(false);
    }
  }

  if (pixError) {
    return <PixErrorMessage error={pixError} onBack={onBack} />;
  }

  if (!pix) {
    return <p style={{ textAlign: 'center', color: 'var(--ink-dim)', fontWeight: 600 }}>Gerando o QR Code do Pix...</p>;
  }

  return (
    <PaymentLayout
      side={
        <>
          <div className="purchase-urgency-box">
            <p>Após o pagamento, seu código chega por e-mail (ou WhatsApp, se você informou) ainda hoje 🎮</p>
          </div>
        </>
      }
    >
      <p className="purchase-pix-amount">R$ {priceLabel}</p>
      {pixFeePercent > 0 && (
        <p className="card-payment-fee-note">
          Valor inclui a taxa de processamento do Pix ({pixFeePercent.toFixed(2).replace('.', ',')}%).
        </p>
      )}

      <ReservationTimer />

      <div className="purchase-pix-qr-wrap">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={pix.qrCodeImage} alt="QR Code Pix para pagamento" />
      </div>

      <label className="purchase-pix-copy-label" htmlFor="pix-copia-cola">
        Pix Copia e Cola
      </label>
      <div className="purchase-pix-copy-row">
        <input id="pix-copia-cola" type="text" readOnly value={pix.brCode} onFocus={(e) => e.target.select()} />
        <button type="button" className="btn ghost" onClick={onCopy}>
          Copiar
        </button>
      </div>
      {copied && <p className="purchase-copy-feedback">✓ Código copiado!</p>}
      {copyFailed && (
        <p className="purchase-copy-feedback" style={{ color: '#ffd24e' }}>
          Não consegui copiar automaticamente — clique no campo acima e use Ctrl+C.
        </p>
      )}

      {mpPaymentId ? (
        <PixAutoStatus status={autoStatus} onBack={autoStatus === 'failed' ? onExpiredBack : onBack} />
      ) : (
        <>
          {confirmError && (
            <p style={{ color: '#ff8a8a', fontSize: 13, fontWeight: 600, textAlign: 'center', marginBottom: 12 }}>
              {confirmError}
            </p>
          )}

          <div className="purchase-modal-actions">
            <button type="button" className="btn green" onClick={handleConfirm} disabled={confirming}>
              {confirming ? 'Confirmando...' : 'Já paguei — confirmar pedido'}
            </button>
            <button type="button" className="purchase-step-back" onClick={onBack} disabled={confirming}>
              ← Voltar
            </button>
          </div>
        </>
      )}
    </PaymentLayout>
  );
}

// Tela de pagamento em duas colunas no computador (pagamento | "como você
// conheceu a XAN Switch?" + aviso do e-mail), pra caber sem rolar; no
// celular, uma embaixo da outra. Usada pelo Pix, pelo cartão
// (CardPaymentStep.tsx) e pela compra em lote (BulkPurchaseModal.tsx).
// Quando o site é atualizado com a página do cliente já aberta, a versão
// antiga da página chama uma ação que não existe mais no servidor ("Server
// Action ... was not found on the server"). Recarregar resolve, então em vez
// da mensagem técnica mostra um aviso claro com botão de recarregar.
const SITE_UPDATED = '__site_atualizado__';

export function pixThrownError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/Server Action|failed-to-find-server-action/i.test(msg)) return SITE_UPDATED;
  return 'A conexão falhou. Confira a internet e tente de novo.';
}

export function PixErrorMessage({ error, onBack }: { error: string; onBack: () => void }) {
  if (error === SITE_UPDATED) {
    return (
      <>
        <p style={{ color: '#ffd27a', fontSize: 14, fontWeight: 600, textAlign: 'center', marginBottom: 18 }}>
          O site acabou de ser atualizado. Recarregue a página e faça a compra de novo, é rapidinho.
        </p>
        <div className="purchase-modal-actions">
          <button type="button" className="btn primary" onClick={() => window.location.reload()}>
            Recarregar a página
          </button>
        </div>
      </>
    );
  }
  return (
    <>
      <p style={{ color: '#ff8a8a', fontSize: 14, fontWeight: 600, textAlign: 'center', marginBottom: 18 }}>
        Não foi possível gerar o Pix agora: {error}
      </p>
      <button type="button" className="purchase-step-back" onClick={onBack}>
        ← Voltar
      </button>
    </>
  );
}

export function PaymentLayout({ children, side }: { children: ReactNode; side: ReactNode }) {
  return (
    <div className="payment-layout">
      <div className="payment-main">{children}</div>
      <aside className="payment-side">{side}</aside>
    </div>
  );
}

// Etapa 3 (variante crédito parcelado) — explica que o pagamento acontece
// num link externo (configurado por você no admin), pergunta "como você
// conheceu a loja?" e, ao clicar em "Continuar pro pagamento", abre o link
// numa aba nova E registra o pedido com o e-mail já coletado na etapa 2 —
// é esse registro que premia o card colecionável, igual já acontecia só no
// Pix (ver confirmCreditOrderAction em orderActions.ts).
function StepCreditPayment({
  gameId,
  gameName,
  price,
  priceLabel,
  email,
  creditPaymentUrl,
  referralSource,
  setReferralSource,
  onBack,
  onConfirmed
}: {
  gameId: number;
  gameName: string;
  price: number;
  priceLabel: string;
  email: string;
  creditPaymentUrl: string | null;
  referralSource: string | null;
  setReferralSource: (v: string | null) => void;
  onBack: () => void;
  onConfirmed: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  async function handleContinue() {
    if (!creditPaymentUrl) return;
    // window.open primeiro, de forma síncrona — se ficasse esperando a
    // Server Action abaixo terminar, alguns navegadores tratariam a aba
    // nova como um popup não solicitado pelo clique e bloqueariam.
    window.open(creditPaymentUrl, '_blank', 'noopener,noreferrer');

    setConfirming(true);
    setConfirmError(null);
    const result = await confirmWithTimeout(() =>
      confirmCreditOrderAction(gameId, gameName, price, email, referralSource)
    );
    if (result.ok) {
      onConfirmed();
    } else {
      setConfirmError(result.error);
      setConfirming(false);
    }
  }

  return (
    <>
      <p className="purchase-pix-amount">R$ {priceLabel}</p>

      <div className="purchase-urgency-box">
        <p>
          O pagamento parcelado acontece numa aba separada, fora da XAN Switch. Ao clicar em "Continuar pro
          pagamento", abrimos essa aba e já registramos seu pedido aqui — seu card colecionável é liberado na
          hora. Conclua o pagamento por lá; seu código chega por e-mail (ou WhatsApp) assim que a gente confirmar.
        </p>
      </div>

      {confirmError && (
        <p style={{ color: '#ff8a8a', fontSize: 13, fontWeight: 600, textAlign: 'center', marginBottom: 12 }}>
          {confirmError}
        </p>
      )}

      <div className="purchase-modal-actions">
        <button type="button" className="btn credit" onClick={handleContinue} disabled={confirming}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" width={17} height={17}>
            <rect x="1.5" y="5" width="21" height="14" rx="2.2" />
            <path d="M1.5 10h21" strokeLinecap="round" />
          </svg>
          {confirming ? 'Registrando...' : 'Continuar pro pagamento'}
        </button>
        <button type="button" className="purchase-step-back" onClick={onBack} disabled={confirming}>
          ← Voltar
        </button>
      </div>
    </>
  );
}

// Etapa 4 — tela final, depois que o pedido já foi salvo e as notificações
// automáticas já foram disparadas (ver StepPayment acima). Mostra o card
// colecionável ganho nessa compra, com a animação de revelação (ver
// CollectibleCard.tsx), o botão de baixar o card como PNG e o botão pra ver
// a coleção completa (abre "Minha conta" — ver AccountModal.tsx).
function StepCardReveal({
  gameName,
  imageUrl,
  points,
  paymentMethod,
  paidOnline,
  accountEmail,
  onViewCollection,
  onClose
}: {
  gameName: string;
  imageUrl: string | null;
  points: number;
  paymentMethod: PaymentMethod;
  // Pago pelo Mercado Pago (Pix ou cartão): o pagamento já foi aprovado e
  // os pontos já entraram confirmados.
  paidOnline: boolean;
  // Comprou sem estar logado: e-mail do pedido, pra oferecer criar a conta.
  accountEmail: string | null;
  onViewCollection: () => void;
  onClose: () => void;
}) {
  return (
    <>
      <p style={{ textAlign: 'center', fontWeight: 700, fontSize: 15, color: 'var(--ink)', marginBottom: 4 }}>
        {paymentMethod === 'pix' || paidOnline
          ? 'Pagamento confirmado! Seu código chega no seu e-mail (ou WhatsApp, se você informou) ainda hoje 🎮'
          : 'Pedido registrado! Conclua o pagamento na aba que abrimos — seu código chega por e-mail (ou WhatsApp) assim que confirmarmos 🎮'}
      </p>
      <p style={{ textAlign: 'center', fontSize: 13.5, color: 'var(--ink-dim)', marginBottom: 18 }}>
        E olha só o que você ganhou:
      </p>

      <p style={{ textAlign: 'center', fontWeight: 700, fontSize: 14, color: 'var(--gold)', marginBottom: 16 }}>
        🎉 Você ganhou o card de {gameName}! +{points} {points === 1 ? 'ponto' : 'pontos'}
      </p>

      <CollectibleCard gameName={gameName} imageUrl={imageUrl} points={points} />

      <p className="purchase-card-pending-note">
        {paidOnline
          ? 'Seus pontos já estão valendo na sua conta.'
          : 'Seus pontos entram pra valer na sua conta depois que a gente confirmar seu pagamento.'}
      </p>

      {accountEmail && <CreateAccountOffer email={accountEmail} points={points} />}

      <div className="purchase-modal-actions" style={{ marginTop: 18 }}>
        <DownloadCardButton gameName={gameName} imageUrl={imageUrl} points={points} />
        <button type="button" className="btn primary" onClick={onViewCollection}>
          Ver minha coleção
        </button>
      </div>

      <RegionTutorial />

      <div className="purchase-modal-actions">
        <button type="button" className="btn ghost" onClick={onClose}>
          Fechar
        </button>
      </div>
    </>
  );
}

// Tutorial de como trocar a região da conta Nintendo pra Japão — necessário
// pra resgatar os códigos, que são da eShop japonesa. Mostrado só depois da
// confirmação do pagamento (StepConfirm acima e BulkStepConfirm em
// BulkPurchaseModal.tsx), já que é nesse momento que o cliente precisa
// desse passo a passo. A imagem mora em public/, servida direto pelo Next
// como um arquivo estático (não é conteúdo do catálogo, então não precisa
// passar pelo Supabase).
export function RegionTutorial() {
  return (
    <div className="purchase-region-tutorial">
      <p className="purchase-region-tutorial-label">Como trocar a região da sua conta Nintendo pra Japão:</p>
      <a href="/tutorial-troca-regiao.png" target="_blank" rel="noopener noreferrer">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/tutorial-troca-regiao.png" alt="Tutorial: como mudar a região da conta Nintendo de Brasil para Japão" />
      </a>
      <p className="purchase-region-tutorial-hint">Toque na imagem pra ver em tela cheia</p>
    </div>
  );
}
