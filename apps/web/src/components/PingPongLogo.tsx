import { useId } from 'react';

export function PingPongLogo({
  size = 38,
  withWordmark = false,
  className,
  title,
}: {
  size?: number;
  withWordmark?: boolean;
  className?: string;
  title?: string;
}) {
  const rawId = useId().replace(/:/g, '');
  const bgId = `pp-bg-${rawId}`;
  const glowId = `pp-glow-${rawId}`;
  const frontId = `pp-front-${rawId}`;
  const backId = `pp-back-${rawId}`;
  const dotsId = `pp-dots-${rawId}`;
  const orbitId = `pp-orbit-${rawId}`;
  const shadowId = `pp-sh-${rawId}`;
  const textShadowId = `pp-tsh-${rawId}`;

  const emblemTransform = withWordmark
    ? 'translate(0, -42) scale(0.98)'
    : 'translate(-8, -20) scale(1.10)';

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      width={size}
      height={size}
      className={className}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {title ? <title>{title}</title> : null}
      <defs>
        <linearGradient id={bgId} x1="6%" y1="4%" x2="92%" y2="96%">
          <stop offset="0%" stopColor="#FCC58F" />
          <stop offset="34%" stopColor="#FA9870" />
          <stop offset="70%" stopColor="#F86B5B" />
          <stop offset="100%" stopColor="#F64D53" />
        </linearGradient>

        <radialGradient id={glowId} cx="18%" cy="14%" r="58%">
          <stop offset="0%" stopColor="#FFE6C2" stopOpacity="0.46" />
          <stop offset="100%" stopColor="#FFE6C2" stopOpacity="0" />
        </radialGradient>

        <linearGradient id={frontId} x1="22%" y1="12%" x2="82%" y2="94%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="66%" stopColor="#FFF9F8" />
          <stop offset="100%" stopColor="#FFE4DF" />
        </linearGradient>

        <linearGradient id={backId} x1="30%" y1="8%" x2="75%" y2="96%">
          <stop offset="0%" stopColor="#FFF0EC" stopOpacity="0.82" />
          <stop offset="55%" stopColor="#FFCFC7" stopOpacity="0.66" />
          <stop offset="100%" stopColor="#FFB7AD" stopOpacity="0.56" />
        </linearGradient>

        <linearGradient id={dotsId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FA7963" />
          <stop offset="100%" stopColor="#F65555" />
        </linearGradient>

        <linearGradient id={orbitId} x1="0%" y1="85%" x2="100%" y2="15%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.94" />
          <stop offset="48%" stopColor="#FFFFFF" stopOpacity="0.70" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.95" />
        </linearGradient>

        <filter id={shadowId} x="-20%" y="-20%" width="140%" height="145%">
          <feDropShadow
            dx="0"
            dy="10"
            stdDeviation="11"
            floodColor="#C63132"
            floodOpacity="0.21"
          />
        </filter>

        <filter id={textShadowId} x="-15%" y="-15%" width="130%" height="140%">
          <feDropShadow
            dx="0"
            dy="4"
            stdDeviation="5"
            floodColor="#C63132"
            floodOpacity="0.20"
          />
        </filter>
      </defs>

      <rect
        x="0"
        y="0"
        width="512"
        height="512"
        rx="116"
        fill={`url(#${bgId})`}
      />
      <rect
        x="0"
        y="0"
        width="512"
        height="512"
        rx="116"
        fill={`url(#${glowId})`}
      />

      <g transform={emblemTransform}>
        <path
          d="M 258 192 C 294 171, 330 156, 362 147 C 332 162, 297 179, 264 201 Z"
          fill="#FFFFFF"
          fillOpacity="0.80"
        />

        <g filter={`url(#${shadowId})`}>
          <path
            d="M 310 194
               C 368 194, 412 232, 412 281
               C 412 310, 396 335, 371 351
               C 374 363, 381 373, 388 380
               C 392 384, 389 391, 382 390
               C 366 388, 350 381, 338 371
               C 328 373, 318 374, 307 374
               C 247 374, 200 335, 200 283
               C 200 233, 248 194, 310 194 Z"
            fill={`url(#${backId})`}
          />
        </g>

        <g filter={`url(#${shadowId})`}>
          <path
            d="M 216 132
               C 285 132, 339 175, 339 231
               C 339 287, 285 330, 215 330
               C 194 330, 174 326, 157 319
               C 141 330, 124 336, 110 338
               C 101 339, 97 332, 102 324
               C 109 313, 115 301, 117 289
               C 101 273, 92 253, 92 231
               C 92 175, 147 132, 216 132 Z"
            fill={`url(#${frontId})`}
          />
          <circle cx="165" cy="232" r="17.5" fill={`url(#${dotsId})`} />
          <circle cx="215" cy="232" r="17.5" fill={`url(#${dotsId})`} />
          <circle cx="265" cy="232" r="17.5" fill={`url(#${dotsId})`} />
        </g>

        <path
          d="M 99 278
             C 62 312, 57 347, 94 361
             C 142 379, 248 353, 340 302
             C 419 258, 454 209, 431 186
             C 422 177, 405 175, 383 179
             C 401 179, 414 183, 419 192
             C 433 213, 394 257, 321 296
             C 234 343, 140 364, 102 348
             C 76 336, 78 308, 105 281 Z"
          fill={`url(#${orbitId})`}
        />

        <path
          d="M 192 355
             C 256 347, 328 319, 383 279
             C 330 312, 260 340, 194 351 Z"
          fill="#FFFFFF"
          fillOpacity="0.62"
        />

        <g filter={`url(#${shadowId})`}>
          <path
            d="M 442 100
               C 448 98, 451 104, 448 110
               L 415 174
               C 412 180, 405 181, 400 177
               L 389 156
               L 377 175
               C 374 178, 370 177, 370 173
               L 372 146
               L 339 134
               C 333 132, 334 124, 340 122
               L 442 100 Z"
            fill="#FFFFFF"
          />
          <path
            d="M 447 102
               L 372 146
               L 370 173
               C 370 177, 374 178, 377 175
               L 389 156
               L 447 102 Z"
            fill="#F9C7BE"
          />
          <path
            d="M 370 173
               L 389 156
               L 377 175
               C 374 178, 370 177, 370 173 Z"
            fill="#EE9D92"
          />
        </g>
      </g>

      {withWordmark && (
        <g
          filter={`url(#${textShadowId})`}
          transform="translate(256, 424) scale(0.94) translate(-256, -413)"
        >
          <g
            transform="translate(56, 0)"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="15"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M 0 433 L 0 373 L 19 373 A 17 16.5 0 0 1 19 406 L 0 406" />
            <path d="M 57 393 L 57 433" />
            <circle cx="57" cy="371" r="8.5" fill="#FFFFFF" stroke="none" />
            <path d="M 81 393 L 81 433" />
            <path d="M 81 408 A 16.5 16 0 0 1 114 408 L 114 433" />
            <ellipse cx="153" cy="413" rx="16" ry="19.5" />
            <path d="M 169 393 L 169 435 C 169 449, 158 456, 145 456 C 139 456, 134 454, 130 451" />
            <path d="M 197 433 L 197 373 L 216 373 A 17 16.5 0 0 1 216 406 L 197 406" />
            <ellipse cx="272" cy="413" rx="17.5" ry="19.5" />
            <path d="M 312 393 L 312 433" />
            <path d="M 312 408 A 16.5 16 0 0 1 345 408 L 345 433" />
            <ellipse cx="384" cy="413" rx="16" ry="19.5" />
            <path d="M 400 393 L 400 435 C 400 449, 389 456, 376 456 C 370 456, 365 454, 361 451" />
          </g>
        </g>
      )}
    </svg>
  );
}
