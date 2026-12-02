// The sales pipeline vocabulary, shared by the server, the interface and Lume.

export type DealStage = 'new' | 'contacted' | 'audit' | 'proposal' | 'won' | 'lost';
export type DealService = 'website' | 'receptionist' | 'text_back' | 'crm' | 'follow_up' | 'other';
export type DealBilling = 'one_time' | 'monthly';
export type DealSource = 'website_audit' | 'referral' | 'outreach' | 'other';
export type InteractionKind = 'call' | 'email' | 'text' | 'meeting' | 'note';

export const DEAL_STAGES: { value: DealStage; label: string; summary: string }[] = [
  { value: 'new', label: 'New lead', summary: 'Just came in. Reach out within a day.' },
  { value: 'contacted', label: 'Contacted', summary: 'First conversation done. Offer the free website audit.' },
  { value: 'audit', label: 'Audit sent', summary: 'Audit delivered. Walk them through it and find the need.' },
  { value: 'proposal', label: 'Proposal sent', summary: 'Quote is with them. Follow up until they decide.' },
  { value: 'won', label: 'Won', summary: 'Signed. Start the project.' },
  { value: 'lost', label: 'Lost', summary: 'Not this time. Note why.' },
];
export const OPEN_STAGES: DealStage[] = ['new', 'contacted', 'audit', 'proposal'];
export const isClosedStage = (s: DealStage) => s === 'won' || s === 'lost';
export const stageLabel = (s: DealStage) => DEAL_STAGES.find((x) => x.value === s)?.label ?? s;

export const DEAL_SERVICES: { value: DealService; label: string }[] = [
  { value: 'website', label: 'Website' },
  { value: 'receptionist', label: 'Voice receptionist' },
  { value: 'text_back', label: 'Missed-call text-back' },
  { value: 'crm', label: 'Custom CRM' },
  { value: 'follow_up', label: 'Lead follow-up' },
  { value: 'other', label: 'Other' },
];
export const serviceLabel = (s: DealService) => DEAL_SERVICES.find((x) => x.value === s)?.label ?? s;

export const DEAL_SOURCES: { value: DealSource; label: string }[] = [
  { value: 'website_audit', label: 'Free audit request' },
  { value: 'referral', label: 'Referral' },
  { value: 'outreach', label: 'Our outreach' },
  { value: 'other', label: 'Other' },
];
export const sourceLabel = (s: DealSource) => DEAL_SOURCES.find((x) => x.value === s)?.label ?? s;

export const INTERACTION_KINDS: { value: InteractionKind; label: string; verb: string }[] = [
  { value: 'call', label: 'Call', verb: 'called' },
  { value: 'email', label: 'Email', verb: 'emailed' },
  { value: 'text', label: 'Text', verb: 'texted' },
  { value: 'meeting', label: 'Meeting', verb: 'met with' },
  { value: 'note', label: 'Note', verb: 'noted about' },
];
export const kindLabel = (k: InteractionKind) => INTERACTION_KINDS.find((x) => x.value === k)?.label ?? k;
