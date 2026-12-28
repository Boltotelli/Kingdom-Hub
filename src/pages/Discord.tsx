import { useState } from 'react';
import { db, KINGDOM, ok, rpc } from '../api.ts';
import { useT, type Key } from '../i18n.tsx';
import { Field, Loaded, useAction, useLoad } from '../ui.tsx';

type Topic = 'laws' | 'bans' | 'week' | 'ministers' | 'kvk_signup' | 'fdt_signup';
const TOPICS: { topic: Topic; module: string }[] = [
  { topic: 'laws', module: 'laws' }, { topic: 'bans', module: 'bans' }, { topic: 'week', module: 'calendar' }, { topic: 'ministers', module: 'event_ministers' },
  { topic: 'kvk_signup', module: 'kvk_ministers' }, { topic: 'fdt_signup', module: 'fdt' },
];
const PROBLEMS = ['token_missing', 'token_wrong', 'channel_unknown', 'message_deleted', 'no_access', 'no_answer', 'too_long', 'bot_in_use'];
interface Channel { topic: Topic; channel_id: string; enabled: boolean }
interface Alliance { id: string; tag: string; name: string }
interface AllianceChannel { alliance_id: string; channel_id: string; enabled: boolean }
interface Post { id: number; topic: Topic | 'kvk_result'; key: string; message_id: string | null; dirty: boolean; claimed_at: string | null; requested_at: string; sent_at: string | null; error: string | null }

export function Discord({ modules }: { modules: string[] }) {
  const { t, d } = useT();
  const { run, busy, message } = useAction();
  const load = useLoad(async () => {
    const [channels, posts, alliances, own] = await Promise.all([
      ok(db.from('discord_channels').select('topic, channel_id, enabled').eq('kingdom_id', KINGDOM)) as Promise<Channel[]>,
      ok(db.from('discord_messages').select('id, topic, key, message_id, dirty, claimed_at, requested_at, sent_at, error').eq('kingdom_id', KINGDOM).order('requested_at', { ascending: false }).limit(30)) as Promise<Post[]>,
      ok(db.from('alliances').select('id, tag, name').eq('kingdom_id', KINGDOM).eq('active', true).order('tag')) as Promise<Alliance[]>,
      ok(db.from('discord_alliances').select('alliance_id, channel_id, enabled')) as Promise<AllianceChannel[]>,
    ]);
    return { channels, posts, alliances, own };
  }, []);
  const act = (name: string, args: Record<string, unknown>, done: Key) => run(async () => { await rpc(name, { p_kingdom: KINGDOM, ...args }); load.reload(); }, t(done));
  return (
    <>
      <div className="title"><h1>Discord</h1><button onClick={load.reload}>{t('refresh')}</button></div>
      <p>{t('botHint')}</p>
      {message}
      <Loaded from={load}>{({ channels, posts, alliances, own }) => (
        <>
          <h2>{t('channels')}</h2>
          <p>{t('channelsHint')}</p>
          {TOPICS.map(({ topic, module }) => {
            const channel = channels.find((c) => c.topic === topic);
            const on = modules.includes(module);
            return (
              <form key={`${topic}/${channel?.channel_id}/${channel?.enabled}`} className="block" onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                const id = String(form.get('channel')).trim() || channel?.channel_id;
                // Without a channel the topic is off already.
                if (id) act('save_discord_channel', { p_topic: topic, p_channel: id, p_enabled: form.has('enabled') }, 'saved');
                else run(async () => {}, t('saved'));
              }}>
                <h3>{t(`topic_${topic}`)}</h3>
                <p className="quiet">{on ? t(`topicHint_${topic}`) : t('moduleOff')}</p>
                <ChannelFields channel={channel} />
                <div className="buttons">
                  <button className="primary" disabled={busy}>{t('save')}</button>
                  {on && channel?.enabled && topic === 'week' && <button type="button" disabled={busy} onClick={() => act('send_discord', { p_topic: topic, p_key: null, p_new: false }, 'postSoon')}>{t('postWeek')}</button>}
                </div>
              </form>
            );
          })}
          <h2>{t('allianceChannels')}</h2>
          <p>{t(modules.includes('kvk_ministers') ? 'allianceChannelsHint' : 'moduleOff')}</p>
          {alliances.map((a) => {
            const channel = own.find((c) => c.alliance_id === a.id);
            return (
              <form key={`${a.id}/${channel?.channel_id}/${channel?.enabled}`} className="block" onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                const id = String(form.get('channel')).trim() || channel?.channel_id;
                run(async () => {
                  if (!id) return;
                  await rpc('save_discord_alliance', { p_alliance: a.id, p_channel: id, p_enabled: form.has('enabled') });
                  load.reload();
                }, t('saved'));
              }}>
                <h3>{a.tag} <small className="quiet">{a.name}</small></h3>
                <ChannelFields channel={channel} />
                <button className="primary" disabled={busy}>{t('save')}</button>
              </form>
            );
          })}
          <h2>{t('messages')}</h2>
          {posts.length === 0 ? <p className="quiet">{t('noMessages')}</p> : (
            <div className="scroll"><table>
              <thead><tr><th>{t('kind')}</th><th>{t('status')}</th><th>{t('lastPosted')}</th><th /></tr></thead>
              <tbody>{posts.map((p) => {
                const ready = p.topic === 'kvk_result'
                  ? modules.includes('kvk_ministers') && own.some((c) => c.enabled && alliances.some((a) => a.id === c.alliance_id && a.tag === p.key.split('/')[2]))
                  : channels.some((c) => c.topic === p.topic && c.enabled) && modules.includes(TOPICS.find((x) => x.topic === p.topic)!.module);
                const resend = (fresh: boolean) => act('send_discord', { p_topic: p.topic, p_key: p.key, p_new: fresh }, 'postSoon');
                return (
                  <tr key={p.id}>
                    <td>{t(`topic_${p.topic}`)}{p.key !== p.topic && <small className="quiet"> {p.key}</small>}</td>
                    <td className={p.error ? 'bad' : ''}>{p.dirty || p.claimed_at ? t('postWaiting') : p.error ? (PROBLEMS.includes(p.error) ? t(`dc_${p.error}` as Key) : p.error) : t(p.sent_at ? 'posted' : 'notNeeded')}</td>
                    <td>{p.sent_at ? d(p.sent_at) : '–'}</td>
                    <td className="actions">{ready && !p.dirty && !p.claimed_at && <>
                      {p.error && p.error !== 'message_deleted' && <button disabled={busy} onClick={() => resend(false)}>{t('tryAgain')}</button>}
                      {p.message_id && <button disabled={busy} onClick={() => resend(true)}>{t('postNew')}</button>}
                    </>}</td>
                  </tr>
                );
              })}</tbody>
            </table></div>
          )}
        </>
      )}</Loaded>
    </>
  );
}

// The ID is only needed for posting. Whoever enters the first ID wants to post, so that ticks the box.
function ChannelFields({ channel }: { channel: Pick<Channel, 'channel_id' | 'enabled'> | undefined }) {
  const { t } = useT();
  const [on, setOn] = useState(channel?.enabled ?? false);
  return (
    <>
      <Field label={t('channelId')}><input name="channel" required={on} inputMode="numeric" pattern="\s*[0-9]{17,20}\s*" defaultValue={channel?.channel_id} autoComplete="off"
        onChange={(e) => { if (!channel) setOn(e.target.value.trim() !== ''); }} /></Field>
      <label className="check"><input type="checkbox" name="enabled" checked={on} onChange={(e) => setOn(e.target.checked)} />{t('postHere')}</label>
    </>
  );
}
