// Approvals assigned to the signed-in user (sysapproval_approver).
import { SYS_ID_RE, get, list, update } from './table.js';

const TABLE = 'sysapproval_approver';
export const APPROVAL_FIELDS = ['sys_id', 'sysapproval', 'sysapproval.short_description', 'source_table', 'state', 'sys_created_on', 'due_date'];

export async function listApprovals(ctx, me, { all = false, limit = 50 } = {}) {
  const query = `approver=${me.sys_id}${all ? '' : '^state=requested'}^ORDERBYDESCsys_created_on`;
  const { rows } = await list(ctx, TABLE, { query, fields: APPROVAL_FIELDS, limit });
  return rows.map((r) => ({
    for: r.sysapproval,
    what: r['sysapproval.short_description'] ?? '',
    table: r.source_table,
    state: r.state,
    requested: r.sys_created_on,
    due: r.due_date,
    sys_id: r.sys_id,
  }));
}

/** The pending approval of `me` for record NUMBER (or an approval sys_id). */
export async function findApproval(ctx, me, ref) {
  if (SYS_ID_RE.test(ref)) return get(ctx, TABLE, ref, { fields: APPROVAL_FIELDS });
  const { rows } = await list(ctx, TABLE, {
    query: `approver=${me.sys_id}^state=requested^sysapproval.number=${ref.toUpperCase()}`,
    fields: APPROVAL_FIELDS,
    limit: 5,
  });
  if (!rows.length) throw new Error(`no approval waiting on you for ${ref.toUpperCase()} (see: snow approval ls)`);
  if (rows.length > 1) throw new Error(`${rows.length} approvals waiting on you for ${ref}; use the approval sys_id (${rows.map((r) => r.sys_id).join(', ')})`);
  return rows[0];
}

/** Approve or reject. `decision` is "approved" | "rejected". Verifies the state took. */
export async function decide(ctx, approval, decision, comment) {
  const label = decision === 'approved' ? 'Approved' : 'Rejected';
  const rec = await update(ctx, TABLE, approval.sys_id, { state: label, ...(comment ? { comments: comment } : {}) });
  if (String(rec.state).toLowerCase() !== label.toLowerCase()) {
    throw new Error(`ServiceNow kept the approval for ${approval.sysapproval} at "${rec.state}" (sent "${label}")`);
  }
  return rec;
}

const RECORD_FIELDS = ['sys_id', 'sysapproval', 'approver', 'state', 'group', 'group.assignment_group', 'comments', 'sys_created_on', 'sys_updated_on'];

/** Every approval row on the given records (sys_ids), any approver. Unreadable (403) → []. */
export async function loadApprovals(ctx, sysIds) {
  const ids = sysIds.filter((id) => SYS_ID_RE.test(id || ''));
  if (!ids.length) return [];
  try {
    // Flow Designer approvals may set only document_id; legacy workflow approvals set sysapproval.
    const query = `sysapprovalIN${ids.join(',')}^ORdocument_idIN${ids.join(',')}^ORDERBYsys_created_on`;
    const { rows } = await list(ctx, TABLE, { query, fields: RECORD_FIELDS, limit: 200 });
    return rows;
  } catch (e) {
    if (e.name === 'ApiError' && e.status === 403) return [];
    throw e;
  }
}

/**
 * Approval rows → steps in the order they were requested, like the portal's "Step 1, Step 2" list.
 * A user approval is its own step; all rows of one group approval (GAPRV…) form one step.
 * A step is Rejected if anyone rejected, Requested while anyone still has to act, else Approved
 * (or the common state of its rows, e.g. "Not Yet Requested", "No Longer Required").
 */
export function approvalSteps(rows) {
  const steps = new Map();
  for (const r of [...rows].sort((a, b) => String(a.sys_created_on).localeCompare(String(b.sys_created_on)))) {
    const key = r.group || `user:${r.sys_id}`;
    if (!steps.has(key)) steps.set(key, { group: r.group ? r['group.assignment_group'] || r.group : '', on: r.sysapproval ?? '', requested: r.sys_created_on ?? '', approvers: [] });
    steps.get(key).approvers.push({ name: r.approver ?? '', state: r.state ?? '', at: r.sys_updated_on ?? '', comments: r.comments ?? '' });
  }
  return [...steps.values()].map((s) => {
    const with_ = (re) => s.approvers.filter((a) => re.test(a.state)).sort((a, b) => a.name.localeCompare(b.name));
    const rejected = with_(/^rejected$/i);
    const approved = with_(/^approved$/i);
    const waitingOn = with_(/^requested$/i).map((a) => a.name);
    const state = rejected.length ? 'Rejected' : waitingOn.length ? 'Requested' : approved.length ? 'Approved' : s.approvers[0].state;
    const decided = rejected[0] || (state === 'Approved' ? approved[0] : undefined);
    return {
      ...s,
      state,
      approvedBy: approved.map((a) => a.name),
      decidedBy: decided?.name ?? '',
      decidedAt: decided?.at ?? '',
      waitingOn,
    };
  });
}
