import React, { useId } from 'react';

export default function GoldenCoinIcon({ size = 36, className = '' }) {
  const uid = useId().replace(/:/g, '');
  const rimId = `coin-rim-${uid}`;
  const faceId = `coin-face-${uid}`;
  const starId = `coin-star-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      style={{ flexShrink: 0, filter: 'drop-shadow(0 3px 6px rgba(217, 119, 6, 0.32))' }}
    >
      <defs>
        <linearGradient id={rimId} x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FEF08A" />
          <stop offset="35%" stopColor="#F59E0B" />
          <stop offset="78%" stopColor="#B45309" />
          <stop offset="100%" stopColor="#FBBF24" />
        </linearGradient>
        <radialGradient id={faceId} cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#FFFBEB" />
          <stop offset="28%" stopColor="#FDE047" />
          <stop offset="72%" stopColor="#F59E0B" />
          <stop offset="100%" stopColor="#D97706" />
        </radialGradient>
        <linearGradient id={starId} x1="32" y1="17" x2="32" y2="47" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFBEB" />
          <stop offset="100%" stopColor="#FEF08A" />
        </linearGradient>
      </defs>

      {/* Outer Metallic Coin Rim */}
      <circle cx="32" cy="32" r="30" fill={`url(#${rimId})`} stroke="#92400E" strokeOpacity="0.45" strokeWidth="1.5" />

      {/* Recessed Inner Coin Face */}
      <circle cx="32" cy="32" r="23.5" fill={`url(#${faceId})`} stroke="#B45309" strokeOpacity="0.4" strokeWidth="1.5" />

      {/* Subtle Diagonal Shine Streak */}
      <path
        d="M12 27 L27 12 L34 12 L12 34 Z"
        fill="#FFFFFF"
        fillOpacity="0.34"
      />

      {/* Embossed 4-Point Sparkle Star (Shadow + Bright Gold Fill) */}
      <path
        d="M32 18.5 L35.8 28.2 L45.5 32 L35.8 35.8 L32 45.5 L28.2 35.8 L18.5 32 L28.2 28.2 Z"
        fill="#92400E"
        fillOpacity="0.48"
        transform="translate(0, 1.4)"
      />
      <path
        d="M32 18 L35.8 27.7 L45.5 31.5 L35.8 35.3 L32 45 L28.2 35.3 L18.5 31.5 L28.2 27.7 Z"
        fill={`url(#${starId})`}
      />
    </svg>
  );
}
