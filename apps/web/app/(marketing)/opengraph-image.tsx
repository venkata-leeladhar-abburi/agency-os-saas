import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { tokenColour } from '@/lib/token-colours';

export const alt = 'Agency OS. Write the quote once. Get paid from it.';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

/** The link preview: the headline beside the mark, in the brand's colours. */
export default async function OpenGraphImage() {
  const geist = await readFile(
    join(process.cwd(), 'node_modules/geist/dist/fonts/geist-sans/Geist-SemiBold.ttf'),
  );
  const violet = tokenColour('primary');
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        fontFamily: 'Geist',
        background: tokenColour('background'),
        color: tokenColour('foreground'),
      }}
    >
      <div
        style={{
          width: 760,
          padding: '64px 0 64px 72px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ fontSize: 36, letterSpacing: -1 }}>Agency OS</div>
        <div
          style={{
            fontSize: 72,
            lineHeight: 1.04,
            letterSpacing: -3.5,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <div>Write the quote once.</div>
          <div>Get paid from it.</div>
        </div>
      </div>
      <div
        style={{
          flex: 1,
          margin: '0 0 0 48px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: violet,
        }}
      >
        <svg viewBox="0 0 80 80" width={240} height={240}>
          <circle cx="18" cy="18" r="18" fill={tokenColour('primary-foreground')} />
          <rect
            x="44"
            y="0"
            width="36"
            height="36"
            rx="4"
            fill={tokenColour('primary-foreground')}
          />
          <rect
            x="0"
            y="44"
            width="36"
            height="36"
            rx="4"
            fill={tokenColour('primary-foreground')}
          />
          <path d="M44 80A36 36 0 0 1 80 44V80Z" fill={tokenColour('highlight')} />
        </svg>
      </div>
    </div>,
    { ...size, fonts: [{ name: 'Geist', data: geist, weight: 600, style: 'normal' }] },
  );
}
