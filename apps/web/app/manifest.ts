import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/', name: 'NsApp', short_name: 'NsApp', description: 'Stay Connected.', start_url: '/', scope: '/', display: 'standalone', orientation: 'any',
    background_color: '#0B141A', theme_color: '#075E54', categories: ['social', 'communication'],
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [{ name: 'Updates', url: '/updates' }, { name: 'Calls', url: '/calls' }],
  };
}
