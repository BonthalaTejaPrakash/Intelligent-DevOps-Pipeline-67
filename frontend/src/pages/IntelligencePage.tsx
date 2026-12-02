import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { Layout } from '../components/Layout';
import { StatusBadge } from '../components/StatusBadge';
import { api, formatDuration, formatPct, formatTimestamp } from '../lib/api';

interface ProjectOption {
  id: string;
  name: string;
}

interface StageStat {
  stage: string;
  runs: number;
  avg_duration_s: number;
  p95_duration_s: number;
  failure_rate: number;
}

interface RecommendationRow {
  id: string;
  category: string;
  problem_detected: string;
  evidence: string;
  recommended_solution: string;
  expected_improvement: string;
  potential_risk: string;
  status: 'Pending' | 'Accepted' | 'Rejected' | 'Implemented';
  before_metric_s: number | null;
  after_metric_s: number | null;
}

interface AnalysisResponse {
  pipeline_names: string[];
  selected_pipeline: string | null;
  summary?: {
    total_all_runs?: number;
    passed_runs?: number;
    failed_runs?: number;
    avg_duration_s?: number;
    p95_duration_s?: number;
    success_rate?: number | null;
  };
  stages?: StageStat[];
  model?: {
    model_version: string;
    trained_at: string;
    failure_probability: number;
    train_samples: number;
    test_samples: number;
    accuracy: number;
    majority_baseline: number;
    precision: number | null;
    recall: number | null;
    f1_score: number | null;
    false_positive_rate: number | null;
    confusion_matrix: { tn: number; fp: number; fn: number; tp: number };
    impacts?: Array<{ feature: string; weight: number }>;
  } | null;
  reason?: string;
  available_samples?: number;
  recommendations?: RecommendationRow[];
  prediction_history?: Array<{
    id: string;
    failure_probability: number;
    model_version: string;
    accuracy: number | null;
    f1_score: number | null;
    created_at: string;
  }>;
}

export function IntelligencePage({ mode }: { mode: 'intelligence' | 'analytics' }) {
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [projectId, setProjectId] = useState('');
  const [pipelineName, setPipelineName] = useState('');
  const [analysis, setAnalysis] = useState<AnalysisResponse | null>(null);
  const [applyModal, setApplyModal] = useState<{ rec: RecommendationRow; nextStatus: 'Accepted' | 'Implemented' } | null>(
    null
  );

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<ProjectOption[] | { items: ProjectOption[] }>('/api/projects')
      .then((res) => {
        const list = Array.isArray(res) ? res : res.items || [];
        setProjects(list);
        if (list[0]) setProjectId((prev) => prev || list[0].id);
        else setLoading(false);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Unable to load projects');
        setLoading(false);
      });
  }, []);

  const loadAnalysis = useCallback(async () => {
    if (!projectId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ project: projectId });
      if (pipelineName) qs.set('pipeline', pipelineName);
      const res = await api.get<AnalysisResponse>(`/api/intelligence/analysis?${qs.toString()}`);
      setAnalysis(res);
      if (res.selected_pipeline && !pipelineName) setPipelineName(res.selected_pipeline);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to evaluate telemetry');
    } finally {
      setLoading(false);
    }
  }, [projectId, pipelineName]);

  useEffect(() => {
    loadAnalysis();
  }, [loadAnalysis]);

  async function savePrediction() {
    if (!projectId || !analysis?.model || !analysis.selected_pipeline) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(
        `/api/intelligence/predictions?project=${encodeURIComponent(projectId)}&pipeline=${encodeURIComponent(
          analysis.selected_pipeline
        )}`,
        {}
      );
      setNotice('Prediction snapshot recorded.');
      await loadAnalysis();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save snapshot');
    } finally {
      setBusy(false);
    }
  }

  async function updateRecommendation(recId: string, status: RecommendationRow['status']) {
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/api/intelligence/recommendations/${recId}`, { status });
      setApplyModal(null);
      setNotice(`Recommendation marked ${status}.`);
      await loadAnalysis();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setBusy(false);
    }
  }

  const m = analysis?.model;
  const totalRuns = analysis?.summary?.total_all_runs ?? 0;
  const failedRuns = analysis?.summary?.failed_runs ?? 0;
  const passedRuns = analysis?.summary?.passed_runs ?? 0;

  return (
    <Layout
      eyebrow={mode === 'analytics' ? 'OPTIMIZATION' : 'FAILURE PREDICTION'}
      title={mode === 'analytics' ? 'Optimization' : 'How Failure Prediction Works — Working Process'}
      subtitle={
        mode === 'analytics'
          ? 'Recommendations use run history only. Each recommendation shows evidence, benefit, risk and steps.'
          : 'Estimates use only runs in records. No fake accuracy is shown.'
      }
    >
      {/* Scope Bar */}
      <div className="card-panel grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
            Project
          </label>
          <select
            value={projectId}
            onChange={(e) => {
              setProjectId(e.target.value);
              setPipelineName('');
            }}
            className="input-field"
          >
            {projects.length === 0 && <option value="">No projects in workspace</option>}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
            Pipeline
          </label>
          <select value={pipelineName} onChange={(e) => setPipelineName(e.target.value)} className="input-field">
            {!analysis?.pipeline_names?.length && <option value="">All recorded runs</option>}
            {(analysis?.pipeline_names || []).map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div className="rounded-[11px] border border-[#111111] bg-[#FAFAF8] p-3 text-[12px] text-[#111111]">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-[11px] border border-[#E7E5E4] bg-[#F7F7F5] p-3 text-[12px] text-[#111111]">
          {notice}
        </div>
      )}

      {mode === 'intelligence' ? (
        <>
          {/* Working Process Explanation Block matching Page 7 */}
          <div className="card-panel space-y-2 text-[13px] leading-[1.65] text-[#6B6B6B]">
            <div>
              <strong className="text-[#111111]">1 Collect runs</strong> — Gather every recorded run. Total runs:{' '}
              {totalRuns}, Failed runs: {failedRuns}, Success runs: {passedRuns}. Nothing is counted unless it is in
              records.
            </div>
            <div>
              <strong className="text-[#111111]">2 Build features</strong> — For each pipeline extract duration,
              failure trend, commit metadata, branch, and trigger features.
            </div>
            <div>
              <strong className="text-[#111111]">3 Chronological split &amp; train</strong> — Holdout test runs always
              follow training runs strictly in time to prevent future leakage.
            </div>
            <div>
              <strong className="text-[#111111]">4 Calculate risk + Explain</strong> — Review precision, recall, F1,
              confusion matrix, and prediction history snapshots below.
            </div>
          </div>

          {/* Dataset Section matching Page 7 */}
          <div className="card-panel space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="h2">Dataset</h2>
              <button type="button" onClick={loadAnalysis} className="btn-base btn-secondary btn-sm">
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh dataset
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] p-3.5">
                <div className="text-[11px] text-[#6B6B6B]">Total runs</div>
                <div className="mt-1 text-[22px] font-[550] tabular-nums">{totalRuns}</div>
              </div>
              <div className="rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] p-3.5">
                <div className="text-[11px] text-[#6B6B6B]">Labeled runs</div>
                <div className="mt-1 text-[22px] font-[550] tabular-nums">{passedRuns + failedRuns}</div>
              </div>
              <div className="rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] p-3.5">
                <div className="text-[11px] text-[#6B6B6B]">Failed runs</div>
                <div className="mt-1 text-[22px] font-[550] tabular-nums">{failedRuns}</div>
              </div>
              <div className="rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] p-3.5">
                <div className="text-[11px] text-[#6B6B6B]">Success runs</div>
                <div className="mt-1 text-[22px] font-[550] tabular-nums">{passedRuns}</div>
              </div>
            </div>
          </div>

          {/* Train & Result Section matching Page 7 */}
          <div className="card-panel space-y-4">
            <h2 className="h2">Train &amp; Evaluate</h2>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={loadAnalysis} className="btn-base btn-primary btn-sm">
                Run Prediction / Calculate risk
              </button>
              {m && (
                <button type="button" disabled={busy} onClick={savePrediction} className="btn-base btn-secondary btn-sm">
                  Save Snapshot
                </button>
              )}
            </div>

            {loading ? (
              <div className="py-6 text-[13px] text-[#6B6B6B]">Evaluating dataset...</div>
            ) : !m ? (
              <div className="rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] p-4 text-[13px] text-[#6B6B6B]">
                {analysis?.reason ||
                  'At least 12 labeled executions across both success and failure outcomes are required to train and score.'}{' '}
                ({analysis?.available_samples ?? 0} samples currently available).
              </div>
            ) : (
              <div className="space-y-4">
                <div className="rounded-[11px] border border-[#E7E5E4] bg-[#FAFAF8] p-4 space-y-1.5 text-[13px]">
                  <div className="flex items-center gap-2">
                    <span className="font-[550]">Training Result</span>
                    <StatusBadge status="Trained" />
                  </div>
                  <div className="mono text-[12px] text-[#6B6B6B]">
                    Model: {m.model_version} | Dataset: {m.train_samples + m.test_samples} ({m.train_samples} train /{' '}
                    {m.test_samples} holdout) | Next-run failure risk: {formatPct(m.failure_probability)}
                  </div>
                  <div className="mono text-[12px] text-[#111111]">
                    Accuracy: {formatPct(m.accuracy)} (baseline {formatPct(m.majority_baseline)}) | Precision:{' '}
                    {formatPct(m.precision)} | Recall: {formatPct(m.recall)} | F1: {formatPct(m.f1_score)}
                  </div>
                  <div className="mono text-[12px] text-[#6B6B6B]">
                    Confusion Matrix — TP: {m.confusion_matrix.tp}, FP: {m.confusion_matrix.fp}, TN:{' '}
                    {m.confusion_matrix.tn}, FN: {m.confusion_matrix.fn}
                  </div>
                </div>

                {analysis?.prediction_history && analysis.prediction_history.length > 0 && (
                  <div>
                    <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                      Version &amp; Snapshot History
                    </div>
                    <table>
                      <thead>
                        <tr>
                          <th>Version</th>
                          <th>Risk</th>
                          <th>Accuracy</th>
                          <th>Recorded</th>
                        </tr>
                      </thead>
                      <tbody>
                        {analysis.prediction_history.map((ph) => (
                          <tr key={ph.id}>
                            <td className="mono">{ph.model_version}</td>
                            <td className="mono">{formatPct(ph.failure_probability)}</td>
                            <td className="mono">{formatPct(ph.accuracy)}</td>
                            <td className="mono text-[11px] text-[#6B6B6B]">{formatTimestamp(ph.created_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          {/* Optimization Working Process matching Page 8 */}
          <div className="card-panel space-y-4">
            <h2 className="h2">Working process</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {[
                { num: '1. Analyze history', desc: 'Review runs, durations and failures.' },
                { num: '2. Detect bottlenecks', desc: 'Find the slowest stages and repeated failures.' },
                { num: '3. Suggest optimization', desc: 'Propose concrete changes with expected savings.' },
                { num: '4. Apply', desc: 'Apply one change at a time with confirmation.' },
                { num: '5. Measure impact', desc: 'Compare before/after duration and success rate.' },
              ].map((step) => (
                <div key={step.num} className="rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] p-3">
                  <div className="text-[12px] font-[550] text-[#111111]">{step.num}</div>
                  <div className="text-[11px] font-medium text-[#111111]">Done</div>
                  <div className="mt-1 text-[11px] text-[#6B6B6B]">{step.desc}</div>
                </div>
              ))}
            </div>

            <button type="button" onClick={loadAnalysis} className="btn-base btn-primary btn-sm">
              Run optimization analysis
            </button>

            <div className="grid gap-3 sm:grid-cols-4 border-t border-[#E7E5E4] pt-4">
              <div className="rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] p-3.5">
                <div className="text-[11px] text-[#6B6B6B]">Avg duration</div>
                <div className="mt-1 text-[20px] font-[550] tabular-nums">
                  {formatDuration(analysis?.summary?.avg_duration_s ?? null)}
                </div>
              </div>
              <div className="rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] p-3.5">
                <div className="text-[11px] text-[#6B6B6B]">P95 duration</div>
                <div className="mt-1 text-[20px] font-[550] tabular-nums">
                  {formatDuration(analysis?.summary?.p95_duration_s ?? null)}
                </div>
              </div>
              <div className="rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] p-3.5">
                <div className="text-[11px] text-[#6B6B6B]">Success rate</div>
                <div className="mt-1 text-[20px] font-[550] tabular-nums">
                  {formatPct(analysis?.summary?.success_rate ?? null)}
                </div>
              </div>
              <div className="rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] p-3.5">
                <div className="text-[11px] text-[#6B6B6B]">Recommendations</div>
                <div className="mt-1 text-[20px] font-[550] tabular-nums">
                  {analysis?.recommendations?.length ?? 0}
                </div>
              </div>
            </div>
          </div>

          {/* Results Cards matching Page 8 */}
          <div className="card-panel space-y-3">
            <h2 className="h2">Results</h2>
            {loading ? (
              <div className="py-6 text-[13px] text-[#6B6B6B]">Analyzing stage bottlenecks...</div>
            ) : !analysis?.recommendations?.length ? (
              <div className="rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] p-6 text-center text-[13px] text-[#6B6B6B]">
                No bottleneck recommendations generated for this project yet. Record or sync runs first.
              </div>
            ) : (
              analysis.recommendations.map((rec) => (
                <div key={rec.id} className="rounded-[11px] border border-[#E7E5E4] bg-[#FAFAF8] p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[14px] font-[550] text-[#111111]">{rec.problem_detected}</div>
                    <StatusBadge status={rec.status} />
                  </div>
                  <p className="text-[13px] text-[#6B6B6B]">{rec.recommended_solution}</p>
                  <div className="text-[12px] text-[#111111]">
                    Expected improvement: {rec.expected_improvement} | Risk: {rec.potential_risk}
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setApplyModal({ rec, nextStatus: 'Implemented' })}
                      className="btn-base btn-primary btn-sm"
                    >
                      Apply
                    </button>
                    <button
                      type="button"
                      onClick={() => updateRecommendation(rec.id, 'Rejected')}
                      className="btn-base btn-secondary btn-sm"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}

      {applyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/40 p-4">
          <div className="card-panel w-full max-w-[440px] space-y-4">
            <div className="flex items-start justify-between">
              <h2 className="h2">Confirm Apply Optimization</h2>
              <button type="button" onClick={() => setApplyModal(null)} className="btn-base btn-secondary btn-sm">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-[13px] text-[#6B6B6B]">
              Record <strong className="text-[#111111]">{applyModal.rec.problem_detected}</strong> as{' '}
              <strong className="text-[#111111]">{applyModal.nextStatus}</strong> in your organization optimization log?
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setApplyModal(null)} className="btn-base btn-secondary btn-sm">
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => updateRecommendation(applyModal.rec.id, applyModal.nextStatus)}
                className="btn-base btn-primary btn-sm"
              >
                Confirm Apply
              </button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
