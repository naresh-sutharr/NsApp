import App from '@/components/App';

// Every address serves the same shell; screens are chosen in the browser so the app also opens offline.
export const dynamic = 'force-static';
export const generateStaticParams = () => [{ slug: [] }];
export default function Page() { return <App />; }
