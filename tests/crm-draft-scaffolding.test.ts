import { describe, expect, it } from 'vitest';
import { composeGroundedAiDraft, findDraftScaffolding } from '../shared/crm/conversations';

describe('draft scaffolding guard', () => {
  it('flags every kind of internal marker the composer inserts', () => {
    expect(findDraftScaffolding('Hi,\n- Studio is open [fact:fact_ab12]\nBye')).toEqual(['fact reference markers such as [fact:…]']);
    expect(findDraftScaffolding('Hi\n\nTo be confirmed by staff before sending:\n- Fee (To be confirmed)')).toEqual(['the “To be confirmed by staff before sending” list']);
    expect(findDraftScaffolding('Hi\n[Staff guidance noted: be warm]')).toEqual(['the “[Staff guidance noted: …]” note']);
  });

  it('passes a clean, edited reply', () => {
    expect(findDraftScaffolding('Hi Asha,\n\nThe studio is open Tuesday to Saturday, 9:30 to 18:00.\n\nWarm regards,\nThe Common Ground team')).toEqual([]);
  });

  it('flags the composer\'s own raw output, so an unedited draft can never be sent', () => {
    const draft = composeGroundedAiDraft({
      personName: 'Asha',
      subject: 'Studio hours',
      verifiedFacts: [{ id: 'fact_1', status: 'verified', statement: 'Studio tables are open Tuesday to Saturday.', title: 'Hours' } as never],
      staleFacts: [],
      prompt: 'reply warmly',
      programmeProfile: { policies: { feeSummary: '', durationSummary: '', eligibilityCriteria: '' } } as never,
    });
    expect(findDraftScaffolding(draft.bodyText).length).toBe(3);
  });
});
