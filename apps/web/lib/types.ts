export type Vis = 'everyone' | 'contacts' | 'nobody';
export interface Profile { id: string; username: string | null; display_name: string; about: string; avatar_path: string | null }
export interface Person { id: string; username: string | null; display_name: string; about: string | null; avatar_path: string | null; last_seen: string | null; online: boolean }
export interface Settings {
  theme?: 'system' | 'light' | 'dark'; wallpaper?: string; font?: 'small' | 'medium' | 'large'; enterSend?: boolean; lang?: 'en' | 'hi' | 'gu';
  notify?: boolean; notifyGroups?: boolean; preview?: boolean; sound?: 'pop' | 'chime' | 'bell' | 'none'; vibrate?: boolean; callRing?: boolean;
  autoDownload?: boolean; quality?: 'standard' | 'hd';
}
export interface Prefs {
  last_seen_vis: Vis; avatar_vis: Vis; about_vis: Vis; group_add: 'everyone' | 'contacts'; read_receipts: boolean;
  status_vis: 'contacts' | 'except' | 'only'; status_list: string[]; default_disappearing: number; settings: Settings;
}
export interface Contact { id: string; name: string | null; phone: string | null; favorite: boolean }
export type Kind = 'text' | 'image' | 'video' | 'audio' | 'voice' | 'document' | 'sticker' | 'gif' | 'contact' | 'location' | 'live_location' | 'poll' | 'system';
export interface Media { path?: string; mime: string; size: number; name?: string; w?: number; h?: number; duration?: number; thumb?: string; wave?: number[] }
export interface Meta {
  type?: string; targets?: string[]; value?: string | null; user_id?: string; name?: string; lat?: number; lng?: number; until?: string; at?: string;
  question?: string; options?: string[]; multi?: boolean;
}
export interface Msg {
  id: string; seq: number; conversation_id: string; sender_id: string | null; kind: Kind; body: string; media: Media | null; meta: Meta | null;
  view_once: boolean; opened_by: string[] | null; forwarded: boolean; mentions: string[]; created_at: string; edited_at: string | null; deleted_at: string | null; expires_at: string | null;
  reply: { id: string; sender_id: string | null; kind: Kind; body: string; deleted: boolean } | null;
  reactions: { user_id: string; emoji: string }[]; votes: { user_id: string; option: number }[] | null; starred?: boolean;
  /** local only */ state?: 'pending' | 'failed'; progress?: number; error?: string; localUrl?: string;
}
export interface Member { id: string; role: 'admin' | 'member'; d: number; r: number }
export interface Conv {
  id: string; kind: 'direct' | 'group' | 'announcement'; name: string | null; description: string; avatar_path: string | null; community_id: string | null; created_by: string | null; created_at: string;
  send_perm: 'all' | 'admins'; edit_perm: 'all' | 'admins'; add_perm: 'all' | 'admins'; disappearing_seconds: number; invite_code: string | null; role: 'admin' | 'member';
  peer_id: string | null; members: Member[]; pinned_at: string | null; muted_until: string | null; archived: boolean; favorite: boolean; locked: boolean; marked_unread: boolean;
  my_read_seq: number; hidden: boolean; unread: number; mentioned: boolean; last: Msg | null;
}
export interface Status { id: string; user_id: string; kind: 'text' | 'image' | 'video'; body: string; background: string | null; media: Media | null; created_at: string; expires_at: string; seen: boolean; views: { user_id: string; at: string; reaction: string | null }[] | null }
export interface Channel { id: string; name: string; description: string; avatar_path: string | null; owner: boolean; followers: number; role: 'admin' | 'follower' | null; last: { body: string; has_media: boolean; created_at: string } | null }
export interface Post { id: string; seq: number; body: string; media: Media | null; created_at: string; mine: string | null; reactions: Record<string, number> }
export interface Community { id: string; name: string; description: string; avatar_path: string | null; role: 'admin' | 'member'; members_can_add_groups: boolean; invite_code: string | null; members: { id: string; role: 'admin' | 'member' }[]; groups: { id: string; kind: string; name: string; avatar_path: string | null; members: number; joined: boolean }[] }
export interface Call { id: string; conversation_id: string; caller_id: string | null; video: boolean; created_at: string; answered_at: string | null; ended_at: string | null; participants: { id: string; state: 'ringing' | 'joined' | 'declined' | 'left' | 'missed' }[] }
