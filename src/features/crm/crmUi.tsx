// Small pieces shared by the pipeline, deal panel and client pages.
import { formatCents } from '../../../shared/money.ts';
import { diffDays, formatISO } from '../../../shared/dates.ts';
import { stageLabel } from '../../../shared/crm.ts';
import type { Deal, DealStage } from '../../../shared/types.ts';

/** "$1,500", "$99/mo", or "No value yet". */
export function dealValue(d: Pick<Deal, 'valueCents' | 'billing'>, empty = 'No value yet') {
  if (d.valueCents === null) return empty;
  return `${formatCents(d.valueCents)}${d.billing === 'monthly' ? '/mo' : ''}`;
}

/** Follow-up wording and tone: overdue (before today), today, or upcoming. */
export function followUpInfo(followUpOn: string | null, today: string, closed: boolean): { text: string; tone: 'overdue' | 'today' | 'later' | 'none' } {
  if (!followUpOn || closed) return { text: closed ? '' : 'No follow-up set', tone: 'none' };
  if (followUpOn < today) {
    const late = diffDays(today, followUpOn);
    return { text: `Follow-up ${late} day${late === 1 ? '' : 's'} late`, tone: 'overdue' };
  }
  if (followUpOn === today) return { text: 'Follow up today', tone: 'today' };
  return { text: `Follow up ${formatISO(followUpOn, { weekday: 'short', month: 'short', day: 'numeric' })}`, tone: 'later' };
}

export function StagePill({ stage }: { stage: DealStage }) {
  return <span className={`stage-pill st-${stage}`}>{stageLabel(stage)}</span>;
}
