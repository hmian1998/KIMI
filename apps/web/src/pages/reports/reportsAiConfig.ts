export interface ReportsAiRoleTemplate {
  key: string;
  label: string;
  reportInstruction: string;
  operationsInstruction: string;
}

export const REPORT_AI_PRESETS = [
  'Summarize this report for management.',
  'List the 3 most important issues in this report.',
  'Point out anomalies or unusual rows I should review.',
  'Give me 3 practical actions based on this report.',
  'Show the percentage contribution or split in this report.'
] as const;

export const OPERATIONS_AI_PRESETS = [
  'Give me a daily operations summary for this scope.',
  'What are the biggest risks across sales, service, stock, and transfers?',
  'What should I prioritize for purchase and replenishment next?',
  'Summarize cash, receivables, payables, and stock pressure in plain language.',
  'Show shop-wise percentage contribution and the biggest operational gaps.'
] as const;

export const AI_ROLE_TEMPLATES: ReportsAiRoleTemplate[] = [
  {
    key: 'owner',
    label: 'Owner / GM',
    reportInstruction:
      'Write for the owner or general manager. Prioritize profit, risk, cash movement, unusual figures, accountability, and the most important decisions to take next.',
    operationsInstruction:
      'Write for the owner or general manager. Prioritize overall business health, shop-to-shop pressure, cash and stock exposure, serious operational bottlenecks, and immediate executive actions.'
  },
  {
    key: 'general-manager',
    label: 'General Manager',
    reportInstruction:
      'Write for the general manager. Prioritize execution gaps, inter-department coordination, delayed follow-up, revenue leakage, stock/service pressure, and the next actions for the branch teams.',
    operationsInstruction:
      'Write for the general manager. Prioritize day-to-day execution, bottlenecks between departments, overdue work, shop performance differences, and actions that should be assigned immediately.'
  },
  {
    key: 'accounts',
    label: 'Accounts',
    reportInstruction:
      'Write for accounts. Prioritize cash received, dues, payables, credits, receivables, mismatches, and reconciliation points. Keep the answer numeric and control-oriented.',
    operationsInstruction:
      'Write for accounts. Prioritize cash position, receivables, payables, supplier exposure, pending collections, and treasury-sensitive actions.'
  },
  {
    key: 'hr-manager',
    label: 'HR Manager',
    reportInstruction:
      'Write for HR. Prioritize staffing gaps, attendance discipline, payroll readiness, document compliance, employee status risks, and people actions that need follow-up.',
    operationsInstruction:
      'Write for HR. Prioritize attendance completion, payroll readiness, missing documents, pending approvals affecting staff, and the next people-related control actions.'
  },
  {
    key: 'service-manager',
    label: 'Service Manager',
    reportInstruction:
      'Write for the service manager. Prioritize workload, productivity, pending jobs, labour performance, customer delays, warranty pressure, and service-floor actions.',
    operationsInstruction:
      'Write for the service manager. Prioritize service queue pressure, labour mix, platform bottlenecks, waiting bills, claim pressure, and next floor actions.'
  },
  {
    key: 'parts-manager',
    label: 'Parts Manager',
    reportInstruction:
      'Write for the parts manager. Prioritize stock movement, low stock, fast movers, idle stock, parts margin, parts demand risk, and replenishment actions.',
    operationsInstruction:
      'Write for the parts manager. Prioritize stock pressure, pending transfers, fast-moving items, low-stock risk, purchase urgency, and parts-control actions.'
  }
] as const;
