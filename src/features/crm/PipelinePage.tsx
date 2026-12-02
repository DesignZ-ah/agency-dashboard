// The sales pipeline: every deal by stage, drag to move, plus a follow-up
// list so no lead goes quiet.
import { useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { DndContext, KeyboardSensor, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { Avatar, Button, EmptyState, Menu, Notice, Segmented, Skeleton } from '../../components/ui.tsx';
import { useMemberLookup } from '../../components/AddedBy.tsx';
import { useToast } from '../../components/Toast.tsx';
import { Icon } from '../../lib/icons.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { invalidateCrm, keys, useDeals, usePipelineSummary } from '../../lib/queries.ts';
import { useUI } from '../shell/ui.tsx';
import { tzOf, useMeData } from '../shell/me.tsx';
import { dealValue, followUpInfo } from './crmUi.tsx';
import { DEAL_STAGES, isClosedStage, serviceLabel, stageLabel } from '../../../shared/crm.ts';
import { addDays, formatISO, todayIn } from '../../../shared/dates.ts';
import { formatCents } from '../../../shared/money.ts';
import type { Deal, DealStage } from '../../../shared/types.ts';

type View = 'board' | 'followups';
const CLOSED_DAYS = 30;

export function PipelinePage() {
  const me = useMeData();
  const ui = useUI();
  const tz = tzOf(me);
  const today = todayIn(tz);
  const [params, setParams] = useSearchParams();
  const view = (params.get('view') as View) || 'board';
  const mine = params.get('owner') === 'me';
  const q = useDeals(mine ? { ownerId: me.user.id } : {});
  const summary = usePipelineSummary();

  useEffect(() => {
    document.title = 'Pipeline · Lumera Creative';
  }, []);

  const set = (key: string, value: string | null) =>
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (value === null) p.delete(key);
        else p.set(key, value);
        return p;
      },
      { replace: true },
    );

  const deals = q.data ?? [];
  const s = summary.data;

  return (
    <div className="page">
      <header className="page-header">
        <div className="page-header-text">
          <p className="mono-label">Sales</p>
          <h1 className="page-title">Pipeline</h1>
        </div>
        <div className="page-actions">
          <Segmented
            label="Whose deals"
            size="sm"
            value={mine ? 'me' : 'all'}
            options={[
              { value: 'all', label: 'Everyone' },
              { value: 'me', label: 'Mine' },
            ]}
            onChange={(v) => set('owner', v === 'me' ? 'me' : null)}
          />
          <Button variant="primary" icon="plus" onClick={() => ui.openDealEditor()}>
            New deal
          </Button>
        </div>
      </header>

      <section className="pipe-stats" aria-label="Pipeline totals">
        <div className="pipe-stat">
          <span className="mono-label">Open pipeline</span>
          <strong className="mono-num">{s ? formatCents(s.openOneTimeCents) : '—'}</strong>
          <span className="muted-sm">
            {s ? `${s.openMonthlyCents ? `+ ${formatCents(s.openMonthlyCents)}/mo · ` : ''}${s.openCount} open deal${s.openCount === 1 ? '' : 's'}` : ' '}
          </span>
        </div>
        <div className="pipe-stat">
          <span className="mono-label">Won this month</span>
          <strong className="mono-num">{s ? formatCents(s.wonThisMonthOneTimeCents) : '—'}</strong>
          <span className="muted-sm">{s ? `${s.wonThisMonthMonthlyCents ? `+ ${formatCents(s.wonThisMonthMonthlyCents)}/mo · ` : ''}${s.wonThisMonthCount} deal${s.wonThisMonthCount === 1 ? '' : 's'}` : ' '}</span>
        </div>
        <button type="button" className={`pipe-stat pipe-stat-btn ${s?.followUpsDue ? 'is-due' : ''}`} onClick={() => set('view', 'followups')}>
          <span className="mono-label">Follow-ups due</span>
          <strong className="mono-num">{s ? s.followUpsDue : '—'}</strong>
          <span className="muted-sm">{s?.followUpsDue ? 'Today or overdue' : 'All caught up'}</span>
        </button>
      </section>

      <div className="tabs" role="tablist" aria-label="Pipeline views">
        {(
          [
            { value: 'board', label: 'Board' },
            { value: 'followups', label: 'Follow-ups' },
          ] as const
        ).map((v) => (
          <button key={v.value} type="button" role="tab" aria-selected={view === v.value} className={`tab-btn ${view === v.value ? 'is-active' : ''}`} onClick={() => set('view', v.value === 'board' ? null : v.value)}>
            {v.label}
          </button>
        ))}
      </div>

      {q.isError && <Notice tone="danger">{errorMessage(q.error)}</Notice>}
      {q.isPending ? (
        <Skeleton h={240} />
      ) : deals.length === 0 ? (
        <div className="card">
          <EmptyState icon="dollar" title={mine ? 'No deals of yours yet' : 'No deals yet'} action={<Button variant="secondary" icon="plus" onClick={() => ui.openDealEditor()}>Add your first lead</Button>}>
            Every lead becomes a deal: a free audit request, a referral, or someone you reached out to. Move it along as you talk to them.
          </EmptyState>
        </div>
      ) : view === 'board' ? (
        <DealBoard deals={deals} today={today} />
      ) : (
        <FollowUps deals={deals} today={today} />
      )}
    </div>
  );
}

function DealBoard({ deals, today }: { deals: Deal[]; today: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor));
  const cutoff = addDays(today, -CLOSED_DAYS);

  const move = async (deal: Deal, stage: DealStage) => {
    // Show the move straight away; the server answer (or a conflict) refreshes it.
    qc.setQueriesData<Deal[]>({ queryKey: [...keys.deals, 'list'] }, (old) => old?.map((d) => (d.id === deal.id ? { ...d, stage } : d)));
    try {
      await api.patch(`/deals/${deal.id}`, { version: deal.version, changes: { stage } });
      toast({ tone: stage === 'won' ? 'success' : 'info', message: stage === 'won' ? `Won ${deal.title}` : `${deal.title} → ${stageLabel(stage)}` });
    } catch (err) {
      toast({ tone: 'error', message: errorMessage(err) });
    } finally {
      invalidateCrm(qc);
    }
  };
  const onDragEnd = (e: DragEndEvent) => {
    const deal = deals.find((d) => d.id === e.active.id);
    const to = e.over?.id as DealStage | undefined;
    if (deal && to && to !== deal.stage) void move(deal, to);
  };

  return (
    <DndContext sensors={sensors} onDragEnd={onDragEnd}>
      <div className="board pipe-board">
        {DEAL_STAGES.map((s) => {
          const inStage = deals.filter((d) => d.stage === s.value && (!isClosedStage(s.value) || (d.closedAt ?? '').slice(0, 10) >= cutoff));
          return <StageColumn key={s.value} stage={s.value} label={s.label} deals={inStage} today={today} onMove={move} />;
        })}
      </div>
    </DndContext>
  );
}

function StageColumn({ stage, label, deals, today, onMove }: { stage: DealStage; label: string; deals: Deal[]; today: string; onMove: (d: Deal, s: DealStage) => void }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage });
  const ui = useUI();
  const oneTime = deals.filter((d) => d.billing === 'one_time').reduce((n, d) => n + (d.valueCents ?? 0), 0);
  const monthly = deals.filter((d) => d.billing === 'monthly').reduce((n, d) => n + (d.valueCents ?? 0), 0);
  return (
    <section ref={setNodeRef} className={`board-col pipe-col st-${stage} ${isOver ? 'is-over' : ''}`} aria-label={`${label}, ${deals.length} deals`}>
      <header className="board-col-head">
        <span className={`stage-dot st-${stage}`} />
        {label}
        <span className="muted-sm">{deals.length}</span>
        {!isClosedStage(stage) && (
          <button type="button" className="icon-btn icon-btn-sm icon-btn-ghost board-add" aria-label={`Add deal to ${label}`} onClick={() => ui.openDealEditor(null, { stage })}>
            <Icon name="plus" size={15} />
          </button>
        )}
      </header>
      {(oneTime > 0 || monthly > 0) && (
        <p className="pipe-col-total mono-num">
          {oneTime > 0 && formatCents(oneTime)}
          {oneTime > 0 && monthly > 0 && ' + '}
          {monthly > 0 && `${formatCents(monthly)}/mo`}
        </p>
      )}
      <div className="board-cards">
        {deals.map((d) => (
          <DealCard key={d.id} deal={d} today={today} onMove={onMove} />
        ))}
        {deals.length === 0 && <p className="board-empty">{isClosedStage(stage) ? `None in the last ${CLOSED_DAYS} days` : 'Drop deals here'}</p>}
      </div>
    </section>
  );
}

function DealCard({ deal, today, onMove }: { deal: Deal; today: string; onMove: (d: Deal, s: DealStage) => void }) {
  const ui = useUI();
  const lookup = useMemberLookup();
  const owner = lookup(deal.ownerId);
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: deal.id });
  const style = transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined;
  const fu = followUpInfo(deal.followUpOn, today, isClosedStage(deal.stage));
  return (
    <article ref={setNodeRef} style={style} className={`board-card deal-card ${isDragging ? 'is-dragging' : ''}`} {...attributes} {...listeners} aria-roledescription="Draggable deal">
      <div className="board-card-top">
        <button type="button" className="board-card-title" onClick={() => ui.openDeal(deal.id)} onPointerDown={(e) => e.stopPropagation()}>
          {deal.title}
        </button>
        <span onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <Menu
            label={`Move ${deal.title}`}
            items={DEAL_STAGES.filter((s) => s.value !== deal.stage).map((s) => ({ label: `Move to ${s.label}`, icon: 'arrowRight' as const, onSelect: () => onMove(deal, s.value) }))}
          />
        </span>
      </div>
      <p className="board-card-project">
        {deal.clientName} · {serviceLabel(deal.service)}
      </p>
      <div className="board-card-meta">
        <span className="deal-card-value mono-num">{dealValue(deal, '—')}</span>
        {owner && <Avatar member={owner} size={20} />}
      </div>
      {fu.tone !== 'none' && <span className={`due due-${fu.tone === 'later' ? 'none' : fu.tone} deal-card-follow`}>{fu.text}</span>}
    </article>
  );
}

function FollowUps({ deals, today }: { deals: Deal[]; today: string }) {
  const ui = useUI();
  const lookup = useMemberLookup();
  const weekEnd = addDays(today, 7);
  const groups = useMemo(() => {
    const open = deals.filter((d) => !isClosedStage(d.stage)).sort((a, b) => (a.followUpOn ?? '9999').localeCompare(b.followUpOn ?? '9999'));
    return [
      { key: 'overdue', label: 'Overdue', items: open.filter((d) => d.followUpOn && d.followUpOn < today) },
      { key: 'today', label: 'Today', items: open.filter((d) => d.followUpOn === today) },
      { key: 'week', label: 'Next 7 days', items: open.filter((d) => d.followUpOn && d.followUpOn > today && d.followUpOn <= weekEnd) },
      { key: 'later', label: 'Later', items: open.filter((d) => d.followUpOn && d.followUpOn > weekEnd) },
      { key: 'none', label: 'No follow-up set', items: open.filter((d) => !d.followUpOn) },
    ].filter((g) => g.items.length);
  }, [deals, today, weekEnd]);

  if (groups.length === 0)
    return (
      <div className="card">
        <EmptyState icon="check" title="No open deals">
          Won and lost deals don’t need follow-ups.
        </EmptyState>
      </div>
    );
  return (
    <div className="stack-lg">
      {groups.map((g) => (
        <section key={g.key} className="card" aria-labelledby={`fu-${g.key}`}>
          <div className="card-header">
            <h2 className="card-title" id={`fu-${g.key}`}>
              {g.label} <span className="muted-sm">{g.items.length}</span>
            </h2>
          </div>
          <ul className="fu-list">
            {g.items.map((d) => {
              const owner = lookup(d.ownerId);
              return (
                <li key={d.id}>
                  <button type="button" className="fu-item" onClick={() => ui.openDeal(d.id)}>
                    <span className={`fu-date ${g.key === 'overdue' ? 'is-overdue' : ''}`}>{d.followUpOn ? formatISO(d.followUpOn, { month: 'short', day: 'numeric' }) : '—'}</span>
                    <span className="fu-main">
                      <span className="fu-title">{d.title}</span>
                      <span className="muted-sm">
                        {d.clientName}
                        {d.contactName && ` · ${d.contactName}`} · {stageLabel(d.stage)}
                      </span>
                      {d.nextStep && <span className="fu-next">Next: {d.nextStep}</span>}
                    </span>
                    <span className="mono-num muted-sm">{dealValue(d, '')}</span>
                    {owner && <Avatar member={owner} size={22} />}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
