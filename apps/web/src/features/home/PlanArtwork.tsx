import { useId } from 'react';

export function PlanArtwork({ tier }: { tier: 'free' | 'lite' | 'pro' }) {
  const id = useId();
  const [light, mid, dark] = {
    free: ['#91e7cf', '#3ab49e', '#197c74'],
    lite: ['#a9caff', '#6985ee', '#3c4cb2'],
    pro: ['#ffdf78', '#ff9c36', '#e45e16'],
  }[tier];
  const face = 'url(#' + id + ')';
  return (
    <svg
      className="business-art"
      aria-hidden="true"
      width="80"
      height="66"
      viewBox="0 0 96 78"
    >
      <defs>
        <linearGradient id={id} x1="20%" y1="0%" x2="70%" y2="100%">
          <stop stopColor={light} />
          <stop offset=".62" stopColor={mid} />
          <stop offset="1" stopColor={dark} />
        </linearGradient>
      </defs>
      <ellipse cx="47" cy="68" rx="30" ry="4" fill={dark} opacity=".1" />
      {tier === 'free' ? (
        <>
          <path
            d="M52 21c41-7 43 24 30 34l2 8-12-5q-35 4-29-23Z"
            fill={dark}
            opacity=".55"
          />
          <g transform="rotate(-9 42 36)">
            <path
              d="M41 10c39 0 45 50 1 50l-10-1-16 7 4-13C1 40 9 10 41 10"
              fill={face}
            />
            <path
              d="M17 29q6-16 26-15"
              fill="none"
              stroke="white"
              opacity=".5"
              strokeWidth="3"
              strokeLinecap="round"
            />
            {[28, 41, 54].map((x) => (
              <circle key={x} cx={x} cy="35" r="4" fill="white" />
            ))}
          </g>
        </>
      ) : tier === 'lite' ? (
        <>
          <path d="M7 32 85 6 35 65l-6-21Z" fill={face} />
          <path d="M35 65 48 53 85 6 31 41Z" fill={dark} />
          <path d="M31 41 85 6 40 46 35 65Z" fill={light} />
          <path d="M40 46 85 6 68 64Z" fill={face} />
          <path
            d="M9 32 85 6 31 41"
            stroke="white"
            strokeOpacity=".6"
            strokeWidth="2"
            fill="none"
          />
          <path
            d="M19 49 8 55m15 0-6 7"
            stroke={mid}
            strokeWidth="3"
            strokeLinecap="round"
          />
        </>
      ) : (
        <g transform="rotate(-7 45 40)">
          <path
            d="M11 20 30 34 47 9 64 34 84 20 74 57Q48 65 21 57Z"
            fill={face}
          />
          <path
            d="M21 55 11 20 34 52 47 9 60 52 84 20 74 55Z"
            fill="#ffda75"
            opacity=".65"
          />
          <path
            d="M24 58Q46 63 71 58"
            stroke={face}
            strokeWidth="9"
            strokeLinecap="round"
            fill="none"
          />
          <path d="m47 29 7 10-7 9-7-9Z" fill="#fff3c3" />
          <path d="m47 29 7 10-7 9Z" fill="white" />
          <circle cx="11" cy="20" r="5" fill={face} />
          <circle cx="47" cy="10" r="5.5" fill={face} />
          <circle cx="84" cy="20" r="5" fill={face} />
        </g>
      )}
      <path
        d="m71 3 2 6 6 2-6 2-2 6-2-6-6-2 6-2Z"
        fill={mid}
        transform={tier === 'lite' ? 'translate(-52 3)' : 'translate(-2 0)'}
      />
    </svg>
  );
}
