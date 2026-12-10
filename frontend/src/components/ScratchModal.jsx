import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Sparkles, X, Frown, ArrowUpRight, Clock } from 'lucide-react';
import GoldenCoinIcon from './GoldenCoinIcon';
import './ScratchModal.css';

function formatExpiryDate(dateVal) {
  if (!dateVal) return '';
  try {
    return new Date(dateVal).toLocaleString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return '';
  }
}

function getDaysLeft(dateVal) {
  if (!dateVal) return null;
  const diff = new Date(dateVal).getTime() - Date.now();
  if (Number.isNaN(diff) || diff <= 0) return 0;
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

export default function ScratchModal({ card, onClose, onRevealed }) {
  const dialogRef = useRef(null);
  const canvasRef = useRef(null);
  const isDrawingRef = useRef(false);
  const lastPointRef = useRef(null);
  const revealTriggeredRef = useRef(false);
  const moveCounterRef = useRef(0);
  const revealedSuccessfullyRef = useRef(false);

  const [isRevealing, setIsRevealing] = useState(false);
  const [revealResult, setRevealResult] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    revealTriggeredRef.current = false;
    revealedSuccessfullyRef.current = false;
    setIsRevealing(false);
    setRevealResult(null);
    setErrorMsg('');

    if (!dialog.open) {
      dialog.showModal();
    }

    const handleClose = () => {
      onClose?.(revealedSuccessfullyRef.current);
    };
    dialog.addEventListener('close', handleClose);
    return () => {
      dialog.removeEventListener('close', handleClose);
      if (dialog.open) {
        dialog.close();
      }
    };
  }, [card, onClose]);

  useEffect(() => {
    if (!card || revealResult) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = 270;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);

    const grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, '#FDE047');
    grad.addColorStop(0.45, '#F59E0B');
    grad.addColorStop(1, '#B45309');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 10;
    for (let i = -size; i < size * 2; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + size, size);
      ctx.stroke();
    }
    ctx.restore();

    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.font = '800 18px Outfit, system-ui, sans-serif';
    ctx.fillText('SCRATCH HERE', size / 2, size / 2 - 6);
    ctx.font = '600 12px Outfit, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.fillText('Drag foil or tap button below', size / 2, size / 2 + 18);
  }, [card, revealResult]);

  const triggerReveal = useCallback(async () => {
    if (!card || revealTriggeredRef.current || isRevealing) return;
    revealTriggeredRef.current = true;
    setIsRevealing(true);
    setErrorMsg('');

    try {
      const cardIdentifier = card.cardId || card._id;
      const res = await fetch(`/api/rewards/scratch-cards/${encodeURIComponent(cardIdentifier)}/reveal`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        credentials: 'same-origin',
        body: JSON.stringify({})
      });
      const data = await res.json();
      if (res.ok && data.success) {
        revealedSuccessfullyRef.current = true;
        setRevealResult(data);
        onRevealed?.(data);
      } else {
        revealTriggeredRef.current = false;
        setErrorMsg(data.message || 'Could not reveal this scratch card.');
      }
    } catch {
      revealTriggeredRef.current = false;
      setErrorMsg('Network error while revealing scratch card. Please try again.');
    } finally {
      setIsRevealing(false);
    }
  }, [card, isRevealing, onRevealed]);

  const estimateScratchedFraction = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return 0;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return 0;
    const { width, height } = canvas;
    const pixels = ctx.getImageData(0, 0, width, height).data;
    let total = 0;
    let cleared = 0;
    for (let i = 3; i < pixels.length; i += 64) {
      total += 1;
      if (pixels[i] < 128) cleared += 1;
    }
    return total > 0 ? cleared / total : 0;
  }, []);

  const scratchAt = useCallback(
    (clientX, clientY) => {
      const canvas = canvasRef.current;
      if (!canvas || revealResult || revealTriggeredRef.current) return;
      const rect = canvas.getBoundingClientRect();
      const x = ((clientX - rect.left) / rect.width) * 270;
      const y = ((clientY - rect.top) / rect.height) * 270;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 36;
      ctx.beginPath();
      if (lastPointRef.current) {
        ctx.moveTo(lastPointRef.current.x, lastPointRef.current.y);
      } else {
        ctx.moveTo(x, y);
      }
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.restore();

      lastPointRef.current = { x, y };
      moveCounterRef.current += 1;
      if (moveCounterRef.current % 6 === 0 && estimateScratchedFraction() >= 0.36) {
        triggerReveal();
      }
    },
    [estimateScratchedFraction, revealResult, triggerReveal]
  );

  if (!card) return null;

  const shopName = card.shop?.shopName || 'Partner Shop';
  const coinName = card.coinName || 'Coins';
  const isBetterLuck =
    revealResult &&
    (revealResult.isBetterLuckNextTime === true || Number(revealResult.rewardCoins || 0) <= 0);
  const coinDaysLeft = revealResult?.coinExpiresAt
    ? getDaysLeft(revealResult.coinExpiresAt)
    : revealResult?.coinExpiryDays || card.coinExpiryDays || 30;
  const cardDaysLeft = getDaysLeft(card.cardExpiresAt);

  return (
    <dialog
      ref={dialogRef}
      className="pasr-scratch-dialog"
      aria-labelledby="scratch-dialog-title"
      closedby="closerequest"
    >
      <div className="rw-dialog-inner">
        <div className="rw-dialog-header">
          <h1 id="scratch-dialog-title" className="rw-dialog-title">
            {shopName}
          </h1>
          <button
            type="button"
            className="rw-dialog-close"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close scratch card dialog"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <p style={{ margin: 0, fontSize: '13px', color: '#64748b', textAlign: 'left' }}>
          {card.billNumber ? `Bill #${card.billNumber} • ` : ''}
          {card.billAmount ? `₹${card.billAmount} purchase` : 'Scratch foil below to reveal your reward'}
          {!revealResult && card.cardExpiresAt
            ? ` • Scratch within ${cardDaysLeft === 0 ? 'today' : `${cardDaysLeft}d`}`
            : ''}
        </p>

        <div className="rw-scratch-stage">
          <div className="rw-scratch-prize" aria-live="polite">
            {revealResult ? (
              isBetterLuck ? (
                <div className="rw-prize-pop">
                  <Frown size={50} color="#64748b" aria-hidden="true" style={{ marginBottom: '10px' }} />
                  <div style={{ fontSize: '18px', fontWeight: 800, color: '#334155' }}>
                    Better Luck Next Time!
                  </div>
                  <p style={{ margin: '6px 0 0', fontSize: '12px', color: '#64748b' }}>
                    Keep shopping at {shopName} for more scratch cards.
                  </p>
                </div>
              ) : (
                <div className="rw-prize-pop">
                  <div style={{ display: 'inline-flex', justifyContent: 'center', marginBottom: '8px' }}>
                    <GoldenCoinIcon size={58} />
                  </div>
                  <div
                    style={{
                      fontSize: '11px',
                      fontWeight: 900,
                      letterSpacing: '0.8px',
                      color: '#92400E',
                      textTransform: 'uppercase'
                    }}
                  >
                    Congratulations!
                  </div>
                  <div style={{ fontSize: '25px', fontWeight: 900, color: '#059669', margin: '4px 0' }}>
                    +{revealResult.rewardCoins} {coinName}
                  </div>
                  <div className="rw-expiry-chip">
                    <Clock size={12} aria-hidden="true" />
                    <span>
                      {revealResult.coinExpiresAt
                        ? `Expires ${formatExpiryDate(revealResult.coinExpiresAt)} (${coinDaysLeft}d)`
                        : `Valid for ${coinDaysLeft} days`}
                    </span>
                  </div>
                </div>
              )
            ) : (
              <span style={{ fontSize: '13px', fontWeight: 700, color: '#94a3b8' }}>
                {isRevealing ? 'Unlocking your reward...' : 'Scratching foil...'}
              </span>
            )}
          </div>

          {!revealResult && (
            <canvas
              ref={canvasRef}
              className="rw-scratch-canvas"
              aria-label="Interactive gold scratch foil"
              onPointerDown={(e) => {
                isDrawingRef.current = true;
                lastPointRef.current = null;
                e.currentTarget.setPointerCapture?.(e.pointerId);
                scratchAt(e.clientX, e.clientY);
              }}
              onPointerMove={(e) => {
                if (!isDrawingRef.current) return;
                scratchAt(e.clientX, e.clientY);
              }}
              onPointerUp={() => {
                isDrawingRef.current = false;
                lastPointRef.current = null;
              }}
              onPointerCancel={() => {
                isDrawingRef.current = false;
                lastPointRef.current = null;
              }}
            />
          )}
        </div>

        {errorMsg && (
          <div
            role="alert"
            style={{
              marginBottom: '12px',
              padding: '8px 12px',
              borderRadius: '10px',
              background: '#FEF2F2',
              color: '#991B1B',
              fontSize: '12px',
              fontWeight: 700
            }}
          >
            {errorMsg}
          </div>
        )}

        <div className="rw-btn-row" style={{ marginTop: '8px' }}>
          {!revealResult ? (
            <button
              type="button"
              className="rw-btn-primary"
              onClick={triggerReveal}
              disabled={isRevealing}
              style={{ width: '100%' }}
            >
              <Sparkles size={16} aria-hidden="true" />
              {isRevealing ? 'Revealing Reward...' : 'Reveal Reward Instantly'}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="rw-btn-primary"
                onClick={() => dialogRef.current?.close()}
                style={{ flex: 1 }}
              >
                Claim & Done
              </button>
              {card.shop?._id && (
                <a href={`/shops/${card.shop._id}`} className="rw-btn-secondary">
                  Visit Shop
                  <ArrowUpRight size={15} aria-hidden="true" />
                </a>
              )}
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
