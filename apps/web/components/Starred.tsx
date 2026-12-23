'use client';
import { Star } from 'lucide-react';
import { useEffect, useState } from 'react';
import { stamp } from '@/lib/format';
import { t } from '@/lib/i18n';
import { go } from '@/lib/nav';
import { attempt, nameOf, preview, star, titleOf, useApp } from '@/lib/store';
import { rpc } from '@/lib/supabase';
import type { Msg } from '@/lib/types';
import { Empty, Head, IconBtn, Skeleton } from './ui';
export default function Starred() {
  const s = useApp(), [l, setL] = useState<Msg[]>(); useEffect(() => { void attempt(rpc<Msg[]>('get_starred')).then((r) => setL(r ?? [])); }, []);
  return <><Head title={t('Starred messages')} onBack />{!l ? <Skeleton /> : !l.length ? <Empty icon={<Star size={34} />} title="No starred messages" text="Star a message to find it here later." /> : <div className="min-h-0 flex-1 overflow-y-auto">{l.filter((m) => !s.convs[m.conversation_id]?.locked).map((m) => <div key={m.id} className="mx-auto flex max-w-3xl items-start border-b border-line px-3 hover:bg-hover"><button type="button" className="min-w-0 flex-1 px-2 py-3 text-left" onClick={() => { sessionStorage.setItem('nsapp-jump', JSON.stringify({ conv: m.conversation_id, id: m.id, seq: m.seq })); go(`/c/${m.conversation_id}`); }}><span className="flex justify-between gap-3 text-[13.5px] text-sub"><span className="truncate"><b className="font-semibold text-ink">{nameOf(s, m.sender_id)}</b> in {titleOf(s, s.convs[m.conversation_id])}</span>{stamp(m.created_at)}</span><span className="msg-text line-clamp-4">{preview(s, m)}</span></button><IconBtn label={t('Unstar')} className="mt-2" onClick={() => { setL(l.filter((x) => x.id !== m.id)); void star([m], false); }}><Star size={18} fill="currentColor" className="text-accent" /></IconBtn></div>)}</div>}</>;
}
