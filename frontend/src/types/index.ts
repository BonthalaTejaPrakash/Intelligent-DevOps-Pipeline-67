export interface Capabilities {
  authReady: boolean;
  googleEnabled: boolean;
  recoveryEmailEnabled: boolean;
  supabaseConfigured: boolean;
  supabaseUrl?: string | null;
  supabaseAnonKey?: string | null;
  connectors: Record<string, boolean>;
}

export interface OrganizationSummary {
  id: string;
  name: string;
  role: 'owner' | 'administrator' | 'developer' | 'viewer';
  member_count?: number;
  created_at?: string;
}

export interface UserSession {
  user_id: string;
  email: string;
  full_name: string | null;
  timezone: string;
  organization_id: string;
  organization_name: string;
  role: 'owner' | 'administrator' | 'developer' | 'viewer';
  organizations: OrganizationSummary[];
}

export interface ConnectorCard {
  id: string;
  name: string;
  category: 'scm' | 'cicd' | 'infrastructure' | 'notification';
  mode: 'oauth' | 'derived_github' | 'guided';
  description: string;
  configured: boolean;
  connected: boolean;
  status: string;
  account_label: string | null;
  workspace_url: string | null;
  verified_at: string | null;
  last_sync_at: string | null;
  last_error: string | null;
  imported_count: number;
}

export interface ProjectItem {
  id: string;
  name: string;
  provider: string;
  external_id: string;
  repository_url: string | null;
  description: string | null;
  branch: string | null;
  status: 'Active' | 'Paused' | 'Rollback Required' | 'Archived';
  priority: 'Critical' | 'High' | 'Medium' | 'Low';
  pinned: boolean;
  monitored: boolean;
  position: number;
  deployment_environment: string | null;
  rollback_policy: 'manual_approval' | 'disabled';
  reviewed_at: string | null;
  next_review_at: string | null;
  last_run_at: string | null;
  last_success_at: string | null;
  last_failed_at: string | null;
  total_runs: number;
  successful_runs: number;
  failed_runs: number;
  success_rate: number | null;
  failure_rate: number | null;
}

export interface PipelineRunItem {
  id: string;
  project_id: string;
  project_name: string;
  repository_name?: string;
  provider: string;
  repository_url: string | null;
  external_id: string;
  run_number: number | null;
  pipeline: string;
  branch: string | null;
  commit_sha: string | null;
  commit_message?: string | null;
  status: 'success' | 'failed' | 'running' | 'cancelled' | 'queued' | 'unknown';
  started_at: string;
  ended_at: string | null;
  duration_s: number | null;
  actor: string | null;
  trigger_type: string | null;
  environment: string | null;
  source_url: string | null;
  stages: Record<string, number | null>;
  test_failures: number | null;
  deploy_errors: number | null;
}

export interface DailyActivityRow {
  day: string;
  total: number;
  successful: number;
  failed: number;
  running: number;
  cancelled: number;
}

export interface WorkflowItem {
  id: string;
  project_id: string;
  project_name: string;
  default_branch: string | null;
  project_status: string;
  external_id: string;
  name: string;
  path: string | null;
  provider: string;
  enabled: boolean;
  selected_for_monitoring: boolean;
  priority: 'Critical' | 'High' | 'Medium' | 'Low';
  position: number;
}

export interface FailureAnalysisItem {
  category: string;
  confidence: number;
  summary: string;
  evidence_lines: Array<{ line_number: number; text: string }>;
}

export interface OptimizationRec {
  id: string;
  category: string;
  problem_detected: string;
  evidence: string;
  recommended_solution: string;
  implementation_steps: string[];
  expected_improvement: string;
  potential_risk: string;
  before_metric_s: number | null;
  after_metric_s: number | null;
  status: 'Pending' | 'Accepted' | 'Rejected' | 'Implemented';
  updated_at: string;
}

export interface NotificationEventItem {
  id: string;
  project_id: string | null;
  kind: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  detail: string | null;
  action_url: string | null;
  created_at: string;
  read_at: string | null;
  snoozed_until: string | null;
}
