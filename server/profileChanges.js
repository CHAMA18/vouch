// Helpers for the admin-approved borrower profile workflow.

export const PROFILE_FIELDS = [
  'location',
  'occupation',
  'employer',
  'employmentType',
  'monthlyIncomeCents',
  'monthlyDebtsCents',
];

export const PROFILE_FIELD_LABELS = {
  location: 'Location',
  occupation: 'Occupation',
  employer: 'Employer or business',
  employmentType: 'Employment type',
  monthlyIncomeCents: 'Monthly income after tax',
  monthlyDebtsCents: 'Monthly debt payments',
};

export function snapshotFromProfile(row) {
  if (!row) return null;
  return {
    location: row.location || '',
    occupation: row.occupation || '',
    employer: row.employer || '',
    employmentType: row.employment_type || '',
    monthlyIncomeCents: Number(row.monthly_income_cents) || 0,
    monthlyDebtsCents: Number(row.monthly_debts_cents) || 0,
  };
}

export function diffSnapshots(current, requested) {
  if (!current || !requested) return [];
  return PROFILE_FIELDS.filter((field) => current[field] !== requested[field]).map((field) => ({
    field,
    label: PROFILE_FIELD_LABELS[field] || field,
    before: current[field],
    after: requested[field],
  }));
}

export function metricsFor(snapshot) {
  const income = Number(snapshot?.monthlyIncomeCents) || 0;
  const debts = Number(snapshot?.monthlyDebtsCents) || 0;
  return {
    dtiBps: income > 0 ? Math.round((debts / income) * 10000) : 0,
    headroomCents: Math.max(0, Math.round(income * 0.4) - debts),
  };
}

function parseSnapshot(value) {
  if (!value) return null;
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return null; }
  }
  return value;
}

function iso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function changePayload(row) {
  if (!row) return null;
  const current = parseSnapshot(row.current_snapshot);
  const requested = parseSnapshot(row.requested_changes);
  return {
    id: row.id,
    userId: row.user_id,
    status: row.status,
    current,
    requested,
    diff: diffSnapshots(current, requested),
    userNote: row.user_note || '',
    adminName: row.admin_name || '',
    reviewNote: row.review_note || '',
    createdAt: iso(row.created_at),
    reviewedAt: iso(row.reviewed_at),
    metrics: { before: metricsFor(current), after: metricsFor(requested) },
  };
}
