'use client';
import { ArrowDownLeft, ArrowUpRight, Phone, PhoneMissed, Trash2, Video } from 'lucide-react';
import { useEffect, useState } from 'react';
import { startCall } from '@/lib/call';
import { clock, when } from '@/lib/format';
import { t } from '@/lib/i18n';
import { attempt, loadCalls, nameOf, photoOf, titleOf, useApp } from '@/lib/store';
import { rpc } from '@/lib/supabase';
import { ask, Avatar, cx, Empty, Head, IconBtn, Row, SearchBox, Skeleton, Tabs } from './ui';
export default function Calls() {
  const s = useApp(), me = s.me!.id, [tab, setTab] = useState<'all' | 'missed'>('all'), [q, setQ] = useState(''); useEffect(() => { void loadCalls().catch(() => undefined); }, []);
  const list = s.calls?.map((c) => ({ c, conv: s.convs[c.conversation_id], mine: c.participants.find((p) => p.id === me)?.state })).filter((x) => x.conv && (tab === 'all' || x.mine === 'missed') && titleOf(s, x.conv).toLowerCase().includes(q.toLowerCase()));
  return <><Head title={t('Calls')} right={!!s.calls?.length && <IconBtn label="Clear call history" onClick={async () => { if (await ask({ title: 'Clear call history?', ok: 'Clear', danger: true })) await attempt(rpc('clear_calls').then(loadCalls)); }}><Trash2 size={20} /></IconBtn>} /><SearchBox value={q} set={setQ} placeholder={t('Search')} /><Tabs value={tab} set={setTab} items={[['all', t('All')], ['missed', t('Missed')]]} /><div className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-24">{!list ? <Skeleton /> : !list.length ? <Empty icon={<Phone size={34} />} title="No calls" text="Open a chat and tap the phone or camera to start a call." /> : list.map(({ c, conv, mine }) => { const out = c.caller_id === me, miss = mine === 'missed', I = miss ? PhoneMissed : out ? ArrowUpRight : ArrowDownLeft, name = conv.kind === 'direct' ? nameOf(s, conv.peer_id) : titleOf(s, conv); return <div key={c.id} className="flex items-center pr-3"><div className="min-w-0 flex-1"><Row icon={<Avatar id={conv.peer_id ?? conv.id} name={name} path={photoOf(s, conv)} size={46} />} title={<span className={cx('font-medium', miss && 'text-bad')}>{name}</span>} sub={<span className="flex items-center gap-1.5"><I size={15} className={miss ? 'text-bad' : 'text-accent'} />{t(miss ? 'Missed' : out ? 'Outgoing' : 'Incoming')} · {when(c.created_at)}{c.answered_at && c.ended_at && ` · ${clock((Date.parse(c.ended_at) - Date.parse(c.answered_at)) / 1000)}`}</span>} /></div><IconBtn label={`Call ${name}`} onClick={() => void startCall(conv.id, c.video)}>{c.video ? <Video size={21} className="text-accent" /> : <Phone size={19} className="text-accent" />}</IconBtn></div>; })}</div></>;
}
