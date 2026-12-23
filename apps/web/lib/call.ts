// WebRTC mesh. The person joining offers to everyone already in the call; signalling goes through an
// authorised database function, so only participants of the same call can exchange it.
import { create } from 'zustand';
import { t } from './i18n';
import { ring } from './sound';
import { callHooks, needPeople, push, toast, useApp } from './store';
import { ANON, API, rpc, sb } from './supabase';
import type { Call } from './types';

export interface Peer { stream: MediaStream; state: 'connecting' | 'connected' | 'reconnecting'; video: boolean; quality: 0 | 1 | 2 | 3 }
interface CallState { call: Call | null; phase: 'idle' | 'incoming' | 'outgoing' | 'active'; local: MediaStream | null; peers: Record<string, Peer>; muted: boolean; camera: boolean; facing: 'user' | 'environment'; since: number; small: boolean; sink: string }
const idle: CallState = { call: null, phase: 'idle', local: null, peers: {}, muted: false, camera: false, facing: 'user', since: 0, small: false, sink: '' };
export const useCall = create<CallState>(() => idle);
const get = useCall.getState, set = useCall.setState;
interface Link { pc: RTCPeerConnection; queue: RTCIceCandidateInit[]; offerer: boolean; lost: number; got: number; timer?: ReturnType<typeof setTimeout> }
const links = new Map<string, Link>();
let ice: RTCIceServer[] = [], stopRing: (() => void) | undefined, timeout: ReturnType<typeof setTimeout> | undefined, stats: ReturnType<typeof setInterval> | undefined;
let early: { from: string; data: Sig }[] = [];
type Sig = { sdp?: RTCSessionDescriptionInit; ice?: RTCIceCandidateInit; video?: boolean };
const me = () => useApp.getState().me!.id;
const token = async () => (await sb.auth.getSession()).data.session?.access_token ?? '';
const patchPeer = (id: string, p: Partial<Peer>) => set((s) => (s.peers[id] ? { peers: { ...s.peers, [id]: { ...s.peers[id], ...p } } } : s));
const signal = (to: string, data: Sig) => rpc('signal', { p_call: get().call!.id, p_to: to, p_data: data }).catch(() => undefined);

async function openMedia(video: boolean) {
  const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  let local: MediaStream;
  try { local = await navigator.mediaDevices.getUserMedia({ audio, video: video && { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } } }); }
  catch (e) { if (!video) throw e; local = await navigator.mediaDevices.getUserMedia({ audio }); toast(t('Camera unavailable. Continuing with audio only.')); }
  set({ local, camera: local.getVideoTracks().length > 0, muted: false });
  try { const r = await fetch('/api/ice', { headers: { authorization: `Bearer ${await token()}` } }); ice = r.ok ? (await r.json()).iceServers : []; } catch { ice = []; }
}
function link(id: string, offerer: boolean): Link {
  const old = links.get(id); if (old) return old;
  const pc = new RTCPeerConnection({ iceServers: ice }), stream = new MediaStream(), l: Link = { pc, queue: [], offerer, lost: 0, got: 0 }, { local, call } = get();
  links.set(id, l); needPeople([id]);
  set((s) => ({ phase: 'active', peers: { ...s.peers, [id]: { stream, state: 'connecting', video: call!.video, quality: 0 } } }));
  if (offerer) { pc.addTransceiver(local!.getAudioTracks()[0], { streams: [local!] }); if (call!.video) pc.addTransceiver(local!.getVideoTracks()[0] ?? 'video', { streams: [local!] }); }
  pc.ontrack = (e) => { stream.addTrack(e.track); patchPeer(id, { stream: new MediaStream(stream.getTracks()) }); };
  pc.onicecandidate = (e) => { if (e.candidate) void signal(id, { ice: e.candidate.toJSON() }); };
  pc.onconnectionstatechange = () => {
    const c = pc.connectionState; clearTimeout(l.timer);
    if (c === 'connected') { patchPeer(id, { state: 'connected' }); set((s) => ({ since: s.since || Date.now() })); void signal(id, { video: get().camera }); }
    if (c === 'disconnected' || c === 'failed') { patchPeer(id, { state: 'reconnecting' }); if (l.offerer) l.timer = setTimeout(() => void offer(id, true), c === 'failed' ? 0 : 2500); l.timer ??= setTimeout(() => drop(id), 30_000); }
  };
  return l;
}
async function offer(id: string, restart = false) { const l = links.get(id); if (!l) return; await l.pc.setLocalDescription(await l.pc.createOffer({ iceRestart: restart })); await signal(id, { sdp: l.pc.localDescription!.toJSON() }); }
function drop(id: string) { const l = links.get(id); if (l) { clearTimeout(l.timer); l.pc.close(); links.delete(id); } set((s) => { const peers = { ...s.peers }; delete peers[id]; return { peers }; }); }

async function onSignal(from: string, d: Sig) {
  if (typeof d.video === 'boolean') { patchPeer(from, { video: d.video }); return; }
  const l = link(from, false), { pc } = l;
  if (d.sdp) {
    await pc.setRemoteDescription(d.sdp);
    for (const c of l.queue.splice(0)) await pc.addIceCandidate(c).catch(() => undefined);
    if (d.sdp.type === 'offer') {
      const { local } = get();
      for (const tr of pc.getTransceivers()) { const k = tr.receiver.track.kind, track = local!.getTracks().find((x) => x.kind === k); tr.direction = 'sendrecv'; if (track && !tr.sender.track) { await tr.sender.replaceTrack(track); tr.sender.setStreams?.(local!); } }
      await pc.setLocalDescription(); await signal(from, { sdp: pc.localDescription!.toJSON() });
    }
  } else if (d.ice) { if (pc.remoteDescription) await pc.addIceCandidate(d.ice).catch(() => undefined); else l.queue.push(d.ice); }
}
// one at a time per call, so an offer is fully applied before the candidates that follow it
let chain = Promise.resolve();
const handle = (from: string, d: Sig) => { chain = chain.then(() => onSignal(from, d)).catch((e) => console.warn('signal', e)); };

function watch() {
  clearInterval(stats);
  stats = setInterval(async () => {
    for (const [id, l] of links) {
      let rtt = 0, lost = 0, got = 0;
      (await l.pc.getStats()).forEach((r) => { if (r.type === 'candidate-pair' && r.nominated) rtt = r.currentRoundTripTime ?? 0; if (r.type === 'inbound-rtp') { lost += r.packetsLost ?? 0; got += r.packetsReceived ?? 0; } });
      const dl = lost - l.lost, dg = got - l.got, loss = dl / Math.max(1, dl + dg); l.lost = lost; l.got = got;
      patchPeer(id, { quality: loss > 0.08 || rtt > 0.5 ? 1 : loss > 0.03 || rtt > 0.25 ? 2 : 3 });
    }
  }, 2500);
}
function reset(msg?: string) {
  stopRing?.(); stopRing = undefined; clearTimeout(timeout); clearInterval(stats); early = [];
  for (const id of [...links.keys()]) drop(id);
  get().local?.getTracks().forEach((x) => x.stop()); set(idle, true); if (msg) toast(msg);
}
const micError = (e: unknown) => toast((e as DOMException)?.name === 'NotAllowedError' ? t('Allow microphone access in your browser to make calls.') : t('No microphone was found.'));

export async function startCall(conv: string, video: boolean) {
  if (get().phase !== 'idle') { toast(t('You are already in a call.')); return; }
  set({ ...idle, phase: 'outgoing' });
  try { await openMedia(video); } catch (e) { reset(); micError(e); return; }
  try {
    const call = await rpc<Call>('start_call', { p_conv: conv, p_video: video }); if (get().phase === 'idle') { void rpc('leave_call', { p_call: call.id }); return; }
    set({ call }); needPeople(call.participants.map((p) => p.id)); watch(); void push({ call: call.id });
    try { stopRing = ring(false); } catch { /* no audio output */ }
    timeout = setTimeout(() => { if (get().phase === 'outgoing') { void hangUp(); toast(t('No answer')); } }, 45_000);
  } catch (e) { reset((e as Error).message); }
}
export async function acceptCall() {
  const { call } = get(); if (!call) return; stopRing?.(); stopRing = undefined; clearTimeout(timeout);
  try { await openMedia(call.video); } catch (e) { micError(e); void hangUp(); return; }
  try {
    set({ phase: 'active' }); const c = await rpc<Call>('join_call', { p_call: call.id }); set({ call: c }); watch();
    for (const p of c.participants) if (p.state === 'joined' && p.id !== me()) { link(p.id, true); await offer(p.id); }
    for (const s of early.splice(0)) handle(s.from, s.data);
  } catch (e) { reset((e as Error).message); }
}
export async function hangUp() { const { call } = get(); reset(); if (call) await rpc('leave_call', { p_call: call.id }).catch(() => undefined); }
export function toggleMute() { const { local, muted } = get(); local?.getAudioTracks().forEach((x) => { x.enabled = muted; }); set({ muted: !muted }); }
export function toggleCamera() { const { local, camera } = get(), v = local?.getVideoTracks(); if (!v?.length) { toast(t('No camera was found.')); return; } v.forEach((x) => { x.enabled = !camera; }); set({ camera: !camera }); for (const id of links.keys()) void signal(id, { video: !camera }); }
export async function flipCamera() {
  const { local, facing } = get(), next = facing === 'user' ? 'environment' : 'user', old = local?.getVideoTracks()[0]; if (!local || !old) return;
  old.stop();
  try {
    const track = (await navigator.mediaDevices.getUserMedia({ video: { facingMode: next } })).getVideoTracks()[0];
    for (const l of links.values()) for (const s of l.pc.getSenders()) if (s.track?.kind === 'video') await s.replaceTrack(track);
    set({ local: new MediaStream([...local.getAudioTracks(), track]), facing: next, camera: true });
  } catch { toast(t('No other camera was found.')); }
}
callHooks.call = (c) => {
  const s = get(), mine = c.participants.find((p) => p.id === me())?.state;
  if (s.call?.id === c.id) {
    if (c.ended_at || (s.phase === 'incoming' && mine !== 'ringing')) { reset(s.phase === 'incoming' ? undefined : !c.answered_at ? t('Call declined') : t('Call ended')); return; }
    set({ call: c }); if (s.phase === 'outgoing' && c.participants.some((p) => p.id !== me() && p.state === 'joined')) { stopRing?.(); clearTimeout(timeout); set({ phase: 'active' }); }
    for (const p of c.participants) if (p.state !== 'joined' && links.has(p.id)) drop(p.id);
  } else if (mine === 'ringing' && !c.ended_at && Date.now() - new Date(c.created_at).getTime() < 50_000) {
    if (s.phase !== 'idle') { void rpc('leave_call', { p_call: c.id }).catch(() => undefined); return; } // busy
    set({ ...idle, call: c, phase: 'incoming' }); needPeople(c.participants.map((p) => p.id));
    if (useApp.getState().prefs.settings.callRing !== false) try { stopRing = ring(true); } catch { /* audio locked until first tap */ }
    timeout = setTimeout(() => { if (get().phase === 'incoming') reset(); }, 50_000);
  }
};
callHooks.signal = (p) => { const s = get(); if (s.call?.id !== p.call_id || s.phase === 'incoming') return; if (!s.local) early.push({ from: p.from, data: p.data as Sig }); else handle(p.from, p.data as Sig); };
if (typeof window !== 'undefined') addEventListener('pagehide', () => {
  const { call } = get(); if (!call) return;
  try { const s = JSON.parse(localStorage.getItem('nsapp-auth') ?? '{}'); void fetch(`${API}/rest/v1/rpc/leave_call`, { method: 'POST', keepalive: true, headers: { apikey: ANON, authorization: `Bearer ${s.access_token}`, 'content-type': 'application/json' }, body: JSON.stringify({ p_call: call.id }) }); } catch { /* signed out */ }
});
