declare module 'web-push' {
  export function setVapidDetails(subject: string, publicKey: string, privateKey: string): void;
  export function sendNotification(s: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string, o?: { TTL?: number; urgency?: 'very-low' | 'low' | 'normal' | 'high' }): Promise<unknown>;
}
