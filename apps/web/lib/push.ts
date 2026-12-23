import { t } from './i18n';
import { toast } from './store';
import { rpc } from './supabase';

const KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
/** Ask for permission (only from a tap) and register this device for push. */
export async function enableNotifications(): Promise<boolean> {
  if (!('Notification' in window)) { toast(t('This browser does not support notifications.')); return false; }
  if ((await Notification.requestPermission()) !== 'granted') { toast(t('Notifications are blocked. Allow them in your browser settings.')); return false; }
  const reg = await navigator.serviceWorker?.getRegistration();
  if (reg?.pushManager && KEY) try {
    const raw = Uint8Array.from(atob(KEY.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const j = (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw })).toJSON();
    await rpc('save_push', { p_endpoint: j.endpoint, p_p256dh: j.keys!.p256dh, p_auth: j.keys!.auth });
  } catch { toast(t('Notifications will only arrive while NsApp is open in this browser.')); }
  return true;
}
interface InstallEvent extends Event { prompt: () => Promise<void> }
let install: InstallEvent | null = null;
if (typeof window !== 'undefined') addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); install = e as InstallEvent; });
export const canInstall = () => !!install;
export const installApp = async () => { await install?.prompt(); install = null; };
