import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Field, Notice } from '../../components/ui.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { useMeData } from '../shell/me.tsx';

interface Connection { id: string; label: string; auth: 'slack' | 'bearer' | 'none'; ready: boolean; connected: boolean }

export function McpConnections() {
  const me = useMeData();
  const qc = useQueryClient();
  const key = ['mcp-connections', me.workspace?.id, me.user.id];
  const list = useQuery({ queryKey: key, queryFn: () => api.get<Connection[]>('/lume/connections') });
  const [tokens, setTokens] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const callback = useRef(false);

  useEffect(() => {
    const url = new URL(window.location.href);
    const state = url.searchParams.get('state');
    if (!state || callback.current) return;
    callback.current = true;
    const code = url.searchParams.get('code');
    for (const k of ['code', 'state', 'error']) url.searchParams.delete(k);
    window.history.replaceState(window.history.state, '', url);
    if (!code) { setError('Slack authorization was cancelled.'); return; }
    setBusy('slack');
    api.post('/lume/connections/slack/finish', { state, code })
      .then(() => qc.invalidateQueries({ queryKey: ['mcp-connections'] }))
      .catch(err => setError(errorMessage(err))).finally(() => setBusy(''));
  }, [qc]);

  const change = async (p: Connection, remove: boolean) => {
    setBusy(p.id);
    setError('');
    try {
      if (remove) await api.del(`/lume/connections/${p.id}`);
      else if (p.auth === 'slack') {
        const { url } = await api.post<{ url: string }>('/lume/connections/slack/start');
        window.location.assign(url);
        return;
      } else {
        await api.post(`/lume/connections/${p.id}`, { token: tokens[p.id] });
        setTokens(previous => ({ ...previous, [p.id]: '' }));
      }
      await qc.invalidateQueries({ queryKey: key });
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(''); }
  };
  return <div className="form-grid">
    {list.isPending && <p>Loading connections…</p>}
    {(error || list.isError) && <Notice tone="danger">{error || errorMessage(list.error)}</Notice>}
    {list.data?.map(p => <div className="form-grid" key={p.id}>
      <p><strong>{p.label}</strong> · {p.connected ? 'Connected' : p.ready ? 'Not connected' : 'Needs Slack app setup'}</p>
      {p.auth === 'slack' && p.ready && <p className="field-hint">Signs in with your own Slack account through Slack. Lume gets search and read access to public channels only.</p>}
      {!p.ready && <p className="field-hint">Add the Lumera Slack app credentials to the CRM server to enable sign-in.</p>}
      {!p.connected && p.auth === 'bearer' && <Field label={p.label + ' access token'} htmlFor={'mcp-' + p.id}>
        <input id={'mcp-' + p.id} className="input" type="password" autoComplete="off" value={tokens[p.id] ?? ''}
          onChange={e => setTokens({ ...tokens, [p.id]: e.target.value })} />
      </Field>}
      <div>
        <Button variant="secondary" loading={busy === p.id} disabled={Boolean(busy) || (!p.connected && (!p.ready || (p.auth === 'bearer' && !tokens[p.id]?.trim())))}
          onClick={() => void change(p, p.connected)}>{p.connected ? 'Disconnect' : 'Connect ' + p.label}</Button>
      </div>
    </div>)}
  </div>;
}
