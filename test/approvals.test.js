import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvalSteps } from '../src/approvals.js';

const row = (o) => ({ sys_id: o.id, sysapproval: 'SR-1', approver: o.who, state: o.state, group: o.group ?? '', 'group.assignment_group': o.group ? 'Security Approver' : '', comments: '', sys_created_on: o.created, sys_updated_on: o.updated ?? o.created });

test('user step then group step, in request order; group waits until someone acts', () => {
  const steps = approvalSteps([
    row({ id: 'b', who: 'Nik', state: 'Requested', group: 'GAPRV1', created: '2026-12-02 16:27:04' }),
    row({ id: 'a', who: 'Film', state: 'Approved', created: '2026-12-02 16:20:48', updated: '2026-12-02 16:27:03' }),
    row({ id: 'c', who: 'Job', state: 'Requested', group: 'GAPRV1', created: '2026-12-02 16:27:04' }),
  ]);
  assert.deepEqual(
    steps.map((s) => [s.group, s.state, s.decidedBy, s.decidedAt, s.waitingOn]),
    [
      ['', 'Approved', 'Film', '2026-12-02 16:27:03', []],
      ['Security Approver', 'Requested', '', '', ['Job', 'Nik']],
    ],
  );
});

test('group approved once nobody is left to act; any rejection rejects the step', () => {
  const [approved] = approvalSteps([
    row({ id: 'a', who: 'Nik', state: 'No Longer Required', group: 'G', created: 't1' }),
    row({ id: 'b', who: 'Job', state: 'Approved', group: 'G', created: 't1', updated: 't2' }),
  ]);
  assert.equal(approved.state, 'Approved');
  assert.equal(approved.decidedBy, 'Job');
  const [rejected] = approvalSteps([
    row({ id: 'a', who: 'Nik', state: 'Approved', group: 'G', created: 't1' }),
    row({ id: 'b', who: 'Job', state: 'Rejected', group: 'G', created: 't1', updated: 't3' }),
    row({ id: 'c', who: 'Nop', state: 'Requested', group: 'G', created: 't1' }),
  ]);
  assert.deepEqual([rejected.state, rejected.decidedBy, rejected.decidedAt], ['Rejected', 'Job', 't3']);
  // All-must-approve groups: partly approved is still waiting.
  const [partial] = approvalSteps([
    row({ id: 'a', who: 'Nik', state: 'Approved', group: 'G', created: 't1' }),
    row({ id: 'b', who: 'Job', state: 'Requested', group: 'G', created: 't1' }),
  ]);
  assert.deepEqual([partial.state, partial.approvedBy, partial.waitingOn], ['Requested', ['Nik'], ['Job']]);
});
