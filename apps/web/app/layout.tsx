import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = { title: 'NsApp', description: 'NsApp is a fast, simple messenger for chats, groups, calls and status. Stay Connected.', applicationName: 'NsApp', appleWebApp: { capable: true, title: 'NsApp', statusBarStyle: 'default' }, icons: { icon: '/icon.svg', apple: '/apple-icon.png' }, formatDetection: { telephone: false } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', interactiveWidget: 'resizes-content', themeColor: '#FFFFFF' };
const look = `try{var l=JSON.parse(localStorage.getItem('nsapp-look')||'{}');if(l.theme==='dark'||(l.theme!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark');if(l.lang)document.documentElement.lang=l.lang}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: look }} /></head><body>{children}</body></html>;
}
