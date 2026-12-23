import { createClient } from '@supabase/supabase-js';
import { t } from './i18n';

export const API = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321';
export const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? 'missing';
export const LOCAL_AUTH = process.env.NEXT_PUBLIC_LOCAL_AUTH === '1';
export const sb = createClient(API, ANON, { auth: { storageKey: 'nsapp-auth', detectSessionInUrl: false } });

/** Supabase Auth needs an email; usernames map to an address that can never receive mail (see migration 0004). */
export const loginEmail = (username: string) => `${username}@users.nsapp.invalid`;
export const cleanUsername = (v: string) => v.toLowerCase().replace(/[^a-z0-9_.]/g, '').slice(0, 24);
export const validUsername = (v: string) => /^[a-z0-9_.]{3,24}$/.test(v) && !/^\.|\.\.|\.$/.test(v);

const TEXT: Record<string, string> = {
  rate_limited: 'You are doing that too often. Try again in a little while.', not_a_member: 'You are no longer a member of this chat.', admins_only: 'Only admins can do that.',
  you_blocked: 'Unblock this contact first.', too_late: 'Messages can be edited for 15 minutes only.', cannot_edit: 'This message cannot be edited.', cannot_delete: 'This message can no longer be deleted for everyone.',
  username_taken: 'That username is taken.', bad_username: 'Use 3 to 24 letters, numbers, dots or underscores.', pin_limit: 'You can pin up to 5 chats.', invalid_invite: 'This invite link is not valid any more.', last_admin: 'Make someone else an admin first.',
  group_full: 'This group is full.', already_opened: 'You have already opened this.', cannot_forward: 'This message cannot be forwarded.', call_too_big: 'Group calls support up to 8 people.', call_ended: 'The call has ended.',
  bad_media: 'That file could not be attached.', already_linked: 'That group already belongs to a community.', cannot_suspend_admin: 'Administrators cannot be suspended.', not_found: 'That is no longer available.',
};
export class ApiError extends Error {
  constructor(public code: string, public network: boolean) { super(network ? t('No connection. Check your internet and try again.') : t(TEXT[code] ?? 'Something went wrong. Please try again.')); }
}
/** Session problems are handled in one place (store.ts registers this). */
export const onSessionError: { fn?: (code: string) => void } = {};

export async function rpc<T = void>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error, status } = await sb.rpc(fn, args);
  if (error) {
    const network = status === 0 || status >= 502 || /fetch|network/i.test(error.message);
    if (['session_revoked', 'suspended', 'pin_required', 'not_signed_in'].includes(error.message)) onSessionError.fn?.(error.message);
    throw new ApiError(error.message, network);
  }
  return data as T;
}
