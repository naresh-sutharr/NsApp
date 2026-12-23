'use client';
import { BarChart3, Camera, Check, FileText, ImageIcon, Lock, MapPin, Mic, Navigation, Pause, Play, Plus, Send, Smile, Sticker, Trash2, UserRound, X } from 'lucide-react';
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { kvGet, kvSet } from '@/lib/db';
import { drawSticker, EMOJI, recent, STICKERS, used } from '@/lib/emoji';
import { clock } from '@/lib/format';
import { t } from '@/lib/i18n';
import { sendLocation } from '@/lib/live';
import { nameOf, preview, send, setDraft, toast, unmention, useApp, attempt } from '@/lib/store';
import { rpc } from '@/lib/supabase';
import type { Conv, Msg } from '@/lib/types';
import { AttachPreview, PollMaker } from './Attach';
import { ContactChooser } from './Contacts';
import { ask, Avatar, cx, IconBtn, Menu, useMenu } from './ui';

const now = () => Date.now();
export interface ComposerRef { attach: (f: File[]) => void; focus: () => void }
export const Composer = forwardRef<ComposerRef, { c: Conv; reply: Msg | null; edit: Msg | null; clear: () => void }>(function Composer({ c, reply, edit, clear }, ref) {
  const s = useApp(), [text, setText] = useState(s.drafts[c.id] ?? ''), box = useRef<HTMLTextAreaElement>(null), [panel, setPanel] = useState<false | 'emoji' | 'stickers'>(false), menu = useMenu(), [files, setFiles] = useState<{ list: File[]; doc?: boolean }>(), [modal, setModal] = useState<'poll' | 'contact'>(), [rec, setRec] = useState(false);
  const typed = useRef(0), names = useRef<Record<string, string>>({}), [caret, setCaret] = useState(0), [pick, setPick] = useState(0), enter = s.prefs.settings.enterSend !== false;
  useImperativeHandle(ref, () => ({ attach: (list) => setFiles({ list }), focus: () => box.current?.focus() }));
  const [editing, setEditing] = useState<Msg | null>(null);
  if (edit !== editing) { setEditing(edit); setText(edit ? unmention(s, edit.body) : (s.drafts[c.id] ?? '')); }
  useEffect(() => { if (edit) for (const id of edit.mentions) names.current[nameOf(useApp.getState(), id)] = id; if (reply || edit) box.current?.focus(); }, [reply, edit]);
  useLayoutEffect(() => { const b = box.current; if (b) { b.style.height = '0'; b.style.height = `${Math.min(b.scrollHeight, 144)}px`; } }, [text, rec]);
  const change = (v: string) => {
    setText(v); setCaret(box.current?.selectionStart ?? v.length); if (!edit) setDraft(c.id, v);
    if (v && now() - typed.current > 3000 && !edit) { typed.current = now(); rpc('typing', { p_conv: c.id, p_state: 'typing' }).catch(() => undefined); }
  };
  const insert = (e: string) => { const b = box.current, a = b?.selectionStart ?? text.length, z = b?.selectionEnd ?? a; change(text.slice(0, a) + e + text.slice(z)); used(e); requestAnimationFrame(() => b?.setSelectionRange(a + e.length, a + e.length)); };
  const at = c.kind !== 'direct' ? /(?:^|\s)@([^\s@]*)$/.exec(text.slice(0, caret)) : null, people = at ? c.members.filter((m) => m.id !== s.me!.id && nameOf(s, m.id).toLowerCase().includes(at[1].toLowerCase())).slice(0, 6) : [];
  const mention = (id: string) => { const n = nameOf(s, id); names.current[n] = id; const pos = caret - at![1].length; const v = `${text.slice(0, pos)}${n} ${text.slice(caret)}`; change(v); setCaret(0); box.current?.focus(); };
  const asReply = (m: Msg | null): Msg['reply'] => m && { id: m.id, sender_id: m.sender_id, kind: m.kind, body: m.body.slice(0, 200), deleted: false };
  const submit = () => {
    let body = text.trim(); const mentions: string[] = [];
    for (const [n, id] of Object.entries(names.current).sort((a, b) => b[0].length - a[0].length)) if (body.includes(`@${n}`)) { body = body.replaceAll(`@${n}`, `@[${id}]`); mentions.push(id); }
    if (edit) { if (body !== edit.body && (body || edit.kind !== 'text')) void attempt(rpc('edit_message', { p_id: edit.id, p_body: body })); clear(); return; }
    if (!body) return; if (body.length > 8000) { toast('Messages can be up to 8,000 characters.'); return; }
    void send(c.id, { kind: 'text', body, mentions, reply: asReply(reply) }); names.current = {}; setText(''); setDraft(c.id, ''); typed.current = 0; clear(); box.current?.focus();
  };
  const file = (accept: string, doc?: boolean, capture?: boolean) => { const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.multiple = !capture; if (capture) i.capture = 'environment'; i.onchange = () => { if (i.files?.length) setFiles({ list: [...i.files], doc }); }; i.click(); };
  const sticker = async (f: File) => { await send(c.id, { kind: 'sticker', file: f, body: '', media: { mime: f.type, size: f.size }, reply: asReply(reply) }); clear(); };
  if (c.send_perm === 'admins' && c.role !== 'admin') return <p className="safe-b bg-raised px-6 py-4 text-center text-[14.5px] text-sub">Only admins can send messages here.</p>;
  if (c.peer_id && s.blocked.includes(c.peer_id)) return <div className="safe-b bg-raised py-3 text-center text-[14.5px] text-sub">You blocked this contact. <button className="font-semibold text-accent" onClick={() => void attempt(rpc('set_block', { p_id: c.peer_id, p_on: false }).then(() => useApp.setState((x) => ({ blocked: x.blocked.filter((i) => i !== c.peer_id) }))))}>{t('Unblock')}</button></div>;
  const shown = reply ?? edit;
  return <footer className="safe-b relative z-10 bg-raised">
    {people.length > 0 && <div role="listbox" aria-label="Mention someone" className="absolute bottom-full left-2 right-2 max-w-96 overflow-hidden rounded-xl border border-line bg-panel shadow-lg">{people.map((m, i) => <button key={m.id} type="button" role="option" aria-selected={i === pick % people.length} onClick={() => mention(m.id)} className={cx('flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-hover', i === pick % people.length && 'bg-hover')}><Avatar id={m.id} name={nameOf(s, m.id)} path={s.people[m.id]?.avatar_path} size={32} />{nameOf(s, m.id)}</button>)}</div>}
    {shown && <div className="mx-3 mt-2 flex animate-rise items-center gap-2 rounded-lg border-l-4 border-accent bg-panel px-3 py-2"><div className="min-w-0 flex-1"><p className="text-[13.5px] font-semibold text-accent">{edit ? t('Edit') : nameOf(s, shown.sender_id)}</p><p className="truncate text-[14px] text-sub">{preview(s, shown)}</p></div><IconBtn label={t('Cancel')} onClick={clear}><X size={20} /></IconBtn></div>}
    {rec ? <Recorder conv={c.id} onDone={(f) => { setRec(false); if (f) { void send(c.id, { kind: 'voice', file: f, body: '', media: { mime: f.type, size: f.size }, reply: asReply(reply) }); clear(); } }} /> : <div className="flex items-end gap-1 p-2">
      {!edit && <IconBtn label="Attach" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); menu.openAt(r.left, r.top - 400); }} className="size-11"><Plus size={25} /></IconBtn>}
      <div className="flex min-w-0 flex-1 items-end rounded-3xl bg-panel"><IconBtn label="Emoji and stickers" aria-expanded={!!panel} onClick={() => setPanel(panel ? false : 'emoji')} className="size-11"><Smile size={23} className={panel ? 'text-accent' : ''} /></IconBtn>
        <textarea ref={box} rows={1} value={text} aria-label={t('Type a message')} placeholder={t('Type a message')} className="msg-text min-h-11 min-w-0 flex-1 resize-none bg-transparent py-[11px]" onChange={(e) => change(e.target.value)} onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onPaste={(e) => { const l = [...e.clipboardData.files]; if (l.length) { e.preventDefault(); setFiles({ list: l }); } }}
          onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (people.length && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab'].includes(e.key)) { e.preventDefault(); if (e.key === 'ArrowDown') setPick(pick + 1); else if (e.key === 'ArrowUp') setPick(pick + people.length - 1); else mention(people[pick % people.length].id); return; } if (e.key === 'Enter' && (enter ? !e.shiftKey : e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); } if (e.key === 'Escape') { if (panel) setPanel(false); else clear(); } }} />
        {!text && !edit && <IconBtn label={t('Camera')} className="size-11 md:hidden" onClick={() => file('image/*,video/*', false, true)}><Camera size={22} /></IconBtn>}</div>
      {text.trim() || edit ? <button type="button" aria-label={edit ? t('Save') : t('Send')} onClick={submit} className="grid size-11 shrink-0 animate-pop place-items-center rounded-full bg-brand text-onbrand">{edit ? <Check size={21} /> : <Send size={20} />}</button> : <button type="button" aria-label="Record a voice message" onPointerDown={(e) => { e.preventDefault(); setRec(true); }} onKeyDown={(e) => e.key === 'Enter' && setRec(true)} className="grid size-11 shrink-0 touch-none place-items-center rounded-full bg-brand text-onbrand"><Mic size={21} /></button>}</div>}
    {panel && !rec && <Panel tab={panel} set={setPanel} onEmoji={insert} onSticker={(f) => void sticker(f)} />}
    {menu.at && <Menu at={menu.at} onClose={menu.close} items={[
      { label: t('Photos and videos'), icon: <ImageIcon size={20} />, run: () => file('image/*,video/*') }, { label: t('Camera'), icon: <Camera size={20} />, run: () => file('image/*,video/*', false, true) }, { label: t('Document'), icon: <FileText size={20} />, run: () => file('', true) }, { label: t('Audio'), icon: <Mic size={20} />, run: () => file('audio/*') },
      { label: t('Contact'), icon: <UserRound size={20} />, run: () => setModal('contact') }, { label: t('Poll'), icon: <BarChart3 size={20} />, run: () => setModal('poll') },
      { label: t('Location'), icon: <MapPin size={20} />, run: async () => { if (await ask({ title: 'Send your current location?', body: 'Your browser will ask for permission. The people in this chat will see where you are now.', ok: t('Send') })) void sendLocation(c.id, 0); } },
      { label: t('Live location'), icon: <Navigation size={20} />, run: async () => { const v = await ask({ title: 'Share live location', body: 'People in this chat can follow your position while NsApp is open. You can stop at any time.', options: [['15', '15 minutes'], ['60', '1 hour'], ['480', '8 hours']], ok: 'Share' }); if (v) void sendLocation(c.id, Number(v)); } }]} />}
    {files && <AttachPreview files={files.list} asDoc={files.doc} convs={[c.id]} reply={asReply(reply)} onClose={(ok) => { setFiles(undefined); if (ok) clear(); }} />}
    {modal === 'poll' && <PollMaker onClose={() => setModal(undefined)} onSend={(m) => { setModal(undefined); void send(c.id, { kind: 'poll', body: '', meta: m }); }} />}
    {modal === 'contact' && <ContactChooser title="Send a contact" onClose={() => setModal(undefined)} onPick={(id) => { setModal(undefined); void send(c.id, { kind: 'contact', body: '', meta: { user_id: id } }); }} />}
  </footer>;
});

function Panel({ tab, set, onEmoji, onSticker }: { tab: 'emoji' | 'stickers'; set: (t: 'emoji' | 'stickers') => void; onEmoji: (e: string) => void; onSticker: (f: File) => void }) {
  const [rec] = useState(recent), [mine, setMine] = useState<{ f: File; url: string }[]>([]), scroll = useRef<HTMLDivElement>(null);
  useEffect(() => { void kvGet<File[]>('stickers').then((l) => setMine((l ?? []).map((f) => ({ f, url: URL.createObjectURL(f) })))); }, []);
  const add = async (f: File) => { try { const b = await createImageBitmap(f), k = Math.min(1, 512 / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = b.width * k; c.height = b.height * k; c.getContext('2d')!.drawImage(b, 0, 0, c.width, c.height); const w = new File([await new Promise<Blob>((r) => c.toBlob((x) => r(x!), 'image/webp', 0.9))], 'sticker.webp', { type: 'image/webp' }); const n = [{ f: w, url: URL.createObjectURL(w) }, ...mine].slice(0, 60); setMine(n); void kvSet('stickers', n.map((x) => x.f)); } catch { toast(t('This file could not be read.')); } };
  return <div className="flex h-72 animate-rise flex-col border-t border-line bg-panel"><div className="flex shrink-0 items-center gap-1 px-2 py-1">{tab === 'emoji' ? EMOJI.map(([i, n], k) => <IconBtn key={n} label={n} className="!size-9 text-lg" onClick={() => scroll.current?.querySelector(`#e${k}`)?.scrollIntoView({ block: 'start' })}>{i}</IconBtn>) : <span className="px-3 text-[14px] font-semibold text-sub">Stickers</span>}<span className="flex-1" /><IconBtn label="Emoji" className={tab === 'emoji' ? '!text-accent' : ''} onClick={() => set('emoji')}><Smile size={20} /></IconBtn><IconBtn label="Stickers" className={tab === 'stickers' ? '!text-accent' : ''} onClick={() => set('stickers')}><Sticker size={20} /></IconBtn></div>
    <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">{tab === 'emoji' ? <>{rec.length > 0 && <Grid title="Recent" list={rec} on={onEmoji} />}{EMOJI.map(([, n, l], k) => <Grid key={n} id={`e${k}`} title={n} list={l} on={onEmoji} />)}</> : <div className="grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-2 p-1"><label className="grid aspect-square cursor-pointer place-content-center justify-items-center gap-1 rounded-xl border-2 border-dashed border-line text-center text-[13px] text-sub hover:bg-hover"><Plus />Create<input type="file" accept="image/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void add(f); }} /></label>{mine.map((x) => <button key={x.url} type="button" aria-label="Your sticker" onClick={() => onSticker(x.f)} className="aspect-square rounded-xl p-1.5 hover:bg-hover"><img src={x.url} alt="" className="size-full object-contain" /></button>)}{STICKERS.map((x) => <button key={x[0]} type="button" onClick={() => void drawSticker(x).then(onSticker)} className="grid aspect-square place-content-center justify-items-center gap-1 rounded-xl hover:bg-hover"><span className="text-4xl">{x[2]}</span><span className="rounded-full px-2 py-0.5 text-[12px] font-bold text-white" style={{ background: x[1] }}>{x[0]}</span></button>)}</div>}</div></div>;
}
const Grid = ({ title, list, on, id }: { title: string; list: string[]; on: (e: string) => void; id?: string }) => <section id={id} className="row-cv"><h3 className="px-1.5 py-1 text-[12.5px] font-medium text-sub">{title}</h3><div className="grid grid-cols-[repeat(auto-fill,minmax(38px,1fr))]">{list.map((e) => <button key={e} type="button" onClick={() => on(e)} className="grid h-10 place-items-center rounded-lg text-[25px] hover:bg-hover">{e}</button>)}</div></section>;

/** Hold to talk and release to send; slide left to cancel, slide up (or just tap) to lock hands-free. */
function Recorder({ conv, onDone }: { conv: string; onDone: (f: File | null) => void }) {
  const [locked, setLocked] = useState(false), [ms, setMs] = useState(0), [paused, setPaused] = useState<string | null>(null), [bars, setBars] = useState<number[]>([]), [dx, setDx] = useState(0);
  const r = useRef<{ rec: MediaRecorder; stream: MediaStream; chunks: Blob[]; ctx: AudioContext; send: boolean } | null>(null), done = useRef(onDone), lock = useRef(false), quit = useRef(false);
  useEffect(() => { done.current = onDone; });
  const finish = (send: boolean) => { const x = r.current; quit.current = true; if (!x) { done.current(null); return; } x.send = send; if (x.rec.state !== 'inactive') x.rec.stop(); };
  useEffect(() => {
    let i: ReturnType<typeof setInterval>, live = true, from: { x: number; y: number } | null = null; const t0 = Date.now();
    const up = () => { if (lock.current) return; if (Date.now() - t0 < 500) { lock.current = true; setLocked(true); } else finish(true); };
    const move = (e: PointerEvent) => { if (lock.current) return; from ??= { x: e.clientX, y: e.clientY }; const x = e.clientX - from.x; setDx(Math.min(0, x)); if (x < -110) finish(false); else if (e.clientY - from.y < -70) { lock.current = true; setLocked(true); setDx(0); } };
    addEventListener('pointerup', up); addEventListener('pointercancel', up); addEventListener('pointermove', move);
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).then((stream) => {
      if (!live || quit.current) { stream.getTracks().forEach((x) => x.stop()); if (live) done.current(null); return; }
      const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg'].find((x) => MediaRecorder.isTypeSupported(x)), rec = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 32_000 }), ctx = new AudioContext(), an = ctx.createAnalyser(), buf = new Uint8Array(256); an.fftSize = 256; ctx.createMediaStreamSource(stream).connect(an);
      const x = { rec, stream, chunks: [] as Blob[], ctx, send: false }; r.current = x;
      rec.ondataavailable = (e) => { if (e.data.size) x.chunks.push(e.data); };
      rec.onstop = () => { stream.getTracks().forEach((q) => q.stop()); void ctx.close(); rpc('typing', { p_conv: conv, p_state: 'idle' }).catch(() => undefined); const base = (type ?? 'audio/webm').split(';')[0]; if (live) done.current(x.send && x.chunks.length ? new File(x.chunks, 'voice', { type: base }) : null); };
      rec.start(250); let tick = 0;
      i = setInterval(() => { if (rec.state !== 'recording') return; an.getByteTimeDomainData(buf); const v = Math.max(...buf.map((b) => Math.abs(b - 128))) / 128; setBars((b) => [...b.slice(-47), v]); setMs((m) => m + 100); if (tick++ % 35 === 0) rpc('typing', { p_conv: conv, p_state: 'recording' }).catch(() => undefined); }, 100);
    }).catch((e: DOMException) => { toast(t(e.name === 'NotAllowedError' ? 'Allow microphone access in your browser to record.' : 'No microphone was found.')); if (live) done.current(null); });
    return () => { live = false; clearInterval(i); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); removeEventListener('pointermove', move); const x = r.current; x?.stream.getTracks().forEach((q) => q.stop()); if (x && x.ctx.state !== 'closed') void x.ctx.close(); };
  }, [conv]);
  const pause = () => { const x = r.current; if (!x) return; if (x.rec.state === 'recording') { x.rec.requestData(); x.rec.pause(); setTimeout(() => setPaused(URL.createObjectURL(new Blob(x.chunks, { type: x.rec.mimeType }))), 80); } else { x.rec.resume(); setPaused(null); } };
  return <div className="flex h-15 items-center gap-2 px-2" role="group" aria-label="Voice recording">{locked ? <IconBtn label="Discard recording" onClick={() => finish(false)}><Trash2 size={21} className="text-bad" /></IconBtn> : <span className="w-3" />}<i className={cx('size-2.5 shrink-0 rounded-full bg-danger', !paused && 'animate-pulse')} /><span className="w-11 shrink-0 tabular-nums">{clock(ms / 1000)}</span>
    {paused ? <audio src={paused} controls className="h-10 min-w-0 flex-1" /> : <div className="flex h-9 min-w-0 flex-1 items-center justify-end gap-[3px] overflow-hidden" style={{ transform: `translateX(${dx}px)` }}>{bars.map((b, i) => <i key={i} className="w-[3px] shrink-0 rounded-full bg-accent" style={{ height: `${Math.max(9, b * 130)}%`, maxHeight: '100%' }} />)}</div>}
    {locked ? <><IconBtn label={paused ? 'Resume recording' : 'Pause and preview'} onClick={pause}>{paused ? <Play size={21} /> : <Pause size={21} />}</IconBtn><button type="button" aria-label="Send voice message" onClick={() => finish(true)} className="grid size-11 shrink-0 place-items-center rounded-full bg-brand text-onbrand"><Send size={20} /></button></> : <span className="flex shrink-0 items-center gap-1.5 text-[13px] text-sub"><Lock size={15} />Slide up to lock, left to cancel</span>}</div>;
}
