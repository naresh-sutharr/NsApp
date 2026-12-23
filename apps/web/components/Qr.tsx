'use client';
import { toString } from 'qrcode';
import { useEffect, useState } from 'react';
export function Qr({ text, size }: { text: string; size: number }) {
  const [svg, setSvg] = useState(''); useEffect(() => { void toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#075E54', light: '#FFFFFF' } }).then(setSvg); }, [text]);
  return <div role="img" aria-label="QR code" style={{ width: size, height: size }} className="overflow-hidden rounded-2xl bg-white p-2" dangerouslySetInnerHTML={{ __html: svg }} />;
}
