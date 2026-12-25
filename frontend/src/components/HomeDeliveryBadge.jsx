import React from 'react';

/**
 * Icon-only Home Delivery status badge:
 * House icon overlaid with a green tick (available) or red cross (not available).
 */
export default function HomeDeliveryBadge({ available = true, variant = 'card', style = {} }) {
    const isAvailable = available !== false;
    const isProfile = variant === 'profile';

    const bg = isProfile
        ? (isAvailable ? '#DCFCE7' : '#FEE2E2')
        : 'rgba(255, 255, 255, 0.96)';
    const borderColor = isAvailable ? '#86EFAC' : '#FCA5A5';
    const badgeColor = isAvailable ? '#16A34A' : '#DC2626';
    const title = isAvailable ? 'Home Delivery Available' : 'Home Delivery Not Available';
    const size = isProfile ? 24 : 26;
    const iconSize = isProfile ? 15 : 16;

    return (
        <span
            title={title}
            aria-label={title}
            style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: `${size}px`,
                height: `${size}px`,
                borderRadius: '50%',
                background: bg,
                border: `1.5px solid ${borderColor}`,
                boxShadow: isProfile ? 'none' : '0 2px 6px rgba(15, 23, 42, 0.16)',
                backdropFilter: isProfile ? 'none' : 'blur(4px)',
                flexShrink: 0,
                ...style
            }}
        >
            <svg
                width={iconSize}
                height={iconSize}
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
            >
                <path
                    d="M3 10.5L11 3.8C11.58 3.32 12.42 3.32 13 3.8L21 10.5"
                    stroke={badgeColor}
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
                <path
                    d="M5.5 9.5V19C5.5 19.83 6.17 20.5 7 20.5H13.5"
                    stroke={badgeColor}
                    strokeWidth="2.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
                <path
                    d="M18.5 9.5V13"
                    stroke={badgeColor}
                    strokeWidth="2.1"
                    strokeLinecap="round"
                />
                <circle cx="17.5" cy="17.5" r="5" fill={badgeColor} />
                {isAvailable ? (
                    <path
                        d="M15.3 17.6L16.8 19.1L19.8 16"
                        stroke="#FFFFFF"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                ) : (
                    <path
                        d="M15.7 15.7L19.3 19.3M19.3 15.7L15.7 19.3"
                        stroke="#FFFFFF"
                        strokeWidth="2"
                        strokeLinecap="round"
                    />
                )}
            </svg>
        </span>
    );
}
