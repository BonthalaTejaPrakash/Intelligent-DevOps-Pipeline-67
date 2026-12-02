import { useCallback, useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Layout } from '../components/Layout';
import { StatusBadge } from '../components/StatusBadge';
import { api, formatPct, formatTimestamp } from '../lib/api';

interface CustomModelRow {
  id: string;
  name: string;
  model_type: 'Heuristic' | 'Regression' | 'Classifier';
  description: string | null;
  version: string;
  status: string;
  is_active: boolean;
  trained_samples: number;
  accuracy: number | null;
  precision_score: number | null;
  recall_score: number | null;
  f1_score: number | null;
  confusion_matrix: { tp?: number; fp?: number; tn?: number; fn?: number } | null;
  last_trained_at: string | null;
}

interface PredictResult {
  pipeline_name: string;
  risk_pct: number;
  risk_tier?: string;
  total_runs: number;
  failed_runs: number;
  confidence: string;
  summary: string;
}

interface HistoryRow {
  id: string;
  action: string;
  result: string;
  metadata: { version?: string; samples?: number; accuracy?: number } | null;
  created_at: string;
}

export function ModelsPage() {
  const [models, setModels] = useState<CustomModelRow[]>([]);
  const [pipelines, setPipelines] = useState<string[]>([]);
  const [activePanels, setActivePanels] = useState<Record<string, 'eval' | 'predict' | 'history' | null>>({});
  const [selectedPipe, setSelectedPipe] = useState<Record<string, string>>({});
  const [predictions, setPredictions] = useState<Record<string, PredictResult>>({});
  const [histories, setHistories] = useState<Record<string, HistoryRow[]>>({});

  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<'Heuristic' | 'Regression' | 'Classifier'>('Heuristic');
  const [newDesc, setNewDesc] = useState('');

  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadModels = useCallback(async () => {
    setLoading(true);
    try {
      const [mRes, wfRes] = await Promise.all([
        api.get<CustomModelRow[]>('/api/intelligence/models'),
        api.get<{ items: Array<{ name: string }> }>('/api/workflows?limit=500'),
      ]);
      setModels(Array.isArray(mRes) ? mRes : []);
      const names = Array.from(new Set((wfRes?.items || []).map((w) => w.name))).sort();
      setPipelines(names);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load model registry');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadModels();
  }, [loadModels]);

  async function createModel(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusyId('create');
    setError(null);
    try {
      await api.post('/api/intelligence/models', {
        name: newName.trim(),
        model_type: newType,
        description: newDesc.trim() || undefined,
      });
      setAddOpen(false);
      setNewName('');
      setNewDesc('');
      setNotice('Registered model.');
      await loadModels();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add model');
    } finally {
      setBusyId(null);
    }
  }

  async function seedStarterModels() {
    setBusyId('seed');
    setError(null);
    try {
      await Promise.all([
        api.post('/api/intelligence/models', {
          name: 'Failure Risk',
          model_type: 'Heuristic',
          description: 'Predicts pipeline failure risk from run history.',
        }),
        api.post('/api/intelligence/models', {
          name: 'Duration Estimator',
          model_type: 'Regression',
          description: 'Estimates run duration from past runs.',
        }),
        api.post('/api/intelligence/models', {
          name: 'Flaky Test Detector',
          model_type: 'Classifier',
          description: 'Detects repeated test failures that look flaky.',
        }),
      ]);
      setNotice('Registered the 3 workspace model definitions.');
      await loadModels();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register models');
    } finally {
      setBusyId(null);
    }
  }

  async function trainModel(id: string) {
    setBusyId(`train:${id}`);
    setError(null);
    setNotice(null);
    try {
      const res = await api.post<{ ok: boolean; status: string; reason?: string }>(`/api/intelligence/models/${id}/train`, {});
      setNotice(res.ok ? `Trained model successfully.` : res.reason || res.status);
      setActivePanels((p) => ({ ...p, [id]: 'eval' }));
      await loadModels();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Model training failed');
    } finally {
      setBusyId(null);
    }
  }

  async function runPredict(id: string) {
    const pipe = selectedPipe[id] || pipelines[0];
    if (!pipe) {
      setError('No pipelines available to score yet. Sync workflows first.');
      return;
    }
    setBusyId(`predict:${id}`);
    setError(null);
    try {
      const res = await api.post<PredictResult>(`/api/intelligence/models/${id}/predict`, {
        pipeline_name: pipe,
      });
      setPredictions((prev) => ({ ...prev, [id]: res }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Prediction failed');
    } finally {
      setBusyId(null);
    }
  }

  async function openHistory(id: string) {
    setActivePanels((p) => ({ ...p, [id]: p[id] === 'history' ? null : 'history' }));
    try {
      const rows = await api.get<HistoryRow[]>(`/api/intelligence/models/${id}/history`);
      setHistories((prev) => ({ ...prev, [id]: Array.isArray(rows) ? rows : [] }));
    } catch {
      // ignore
    }
  }

  async function rollbackModel(id: string, version: string) {
    setBusyId(`rollback:${id}`);
    try {
      await api.post(`/api/intelligence/models/${id}/rollback`, { version });
      setNotice(`Rolled back model to ${version}.`);
      await loadModels();
      await openHistory(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rollback failed');
    } finally {
      setBusyId(null);
    }
  }

  async function deleteModel(id: string) {
    try {
      await api.del(`/api/intelligence/models/${id}`);
      await loadModels();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  return (
    <Layout
      eyebrow="MODELS"
      title="Models"
      subtitle="Model registry from records in this workspace. No trained model accuracy is claimed without evaluation."
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-[13px] font-[550] text-[#111111]">Workspace Models ({models.length})</div>
        <div className="flex flex-wrap gap-2">
          {models.length === 0 && (
            <button
              type="button"
              disabled={busyId === 'seed'}
              onClick={seedStarterModels}
              className="btn-base btn-secondary btn-sm"
            >
              Initialize 3 Standard Models
            </button>
          )}
          <button type="button" onClick={() => setAddOpen(true)} className="btn-base btn-primary btn-sm">
            <Plus className="h-3.5 w-3.5" />
            Add Model
          </button>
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

      {loading ? (
        <div className="card-panel py-12 text-center text-[13px] text-[#6B6B6B]">Loading model registry...</div>
      ) : models.length === 0 ? (
        <div className="card-panel py-12 text-center space-y-3">
          <div className="text-[14px] font-[550] text-[#111111]">No models in registry yet</div>
          <p className="text-[13px] text-[#6B6B6B]">
            Add a custom model or initialize the three standard diagnostic models (Failure Risk, Duration Estimator,
            Flaky Test Detector).
          </p>
        </div>
      ) : (
        <div className="grid gap-[18px] lg:grid-cols-3">
          {models.map((cm) => {
            const panel = activePanels[cm.id];
            const cmx = cm.confusion_matrix || {};
            const pred = predictions[cm.id];
            const hist = histories[cm.id] || [];
            return (
              <div key={cm.id} className="card-panel bg-[#FAFAF8] flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="h2">{cm.name}</h2>
                      <StatusBadge status={cm.status} />
                    </div>
                    {cm.description && <p className="mt-1 text-[12px] text-[#6B6B6B]">{cm.description}</p>}
                  </div>

                  <div className="text-[12px] leading-[1.6] text-[#111111]">
                    <div>
                      Type: {cm.model_type} | Version: {cm.version} | Status: {cm.status}
                    </div>
                    <div className="tabular-nums text-[#6B6B6B]">
                      Dataset: {cm.trained_samples} runs | Precision: {formatPct(cm.precision_score)} | Recall:{' '}
                      {formatPct(cm.recall_score)} | F1: {formatPct(cm.f1_score)}
                    </div>
                    <div className="text-[11px] text-[#6B6B6B]">
                      Last trained: {cm.last_trained_at ? formatTimestamp(cm.last_trained_at) : 'Not trained yet'}
                    </div>
                  </div>

                  {/* Action button row matching Page 9/10 */}
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={busyId === `train:${cm.id}`}
                      onClick={() => trainModel(cm.id)}
                      className="btn-base btn-primary btn-sm"
                    >
                      {busyId === `train:${cm.id}` ? 'Training...' : 'Train'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActivePanels((p) => ({ ...p, [cm.id]: p[cm.id] === 'eval' ? null : 'eval' }))}
                      className="btn-base btn-secondary btn-sm"
                    >
                      Evaluate
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setActivePanels((p) => ({ ...p, [cm.id]: p[cm.id] === 'predict' ? null : 'predict' }))
                      }
                      className="btn-base btn-secondary btn-sm"
                    >
                      Predict
                    </button>
                    <button
                      type="button"
                      onClick={() => openHistory(cm.id)}
                      className="btn-base btn-secondary btn-sm"
                    >
                      Version history
                    </button>
                    <button type="button" onClick={() => deleteModel(cm.id)} className="btn-base btn-secondary btn-sm">
                      Delete
                    </button>
                  </div>

                  {/* Inline Evaluation Box matching Page 9/10 */}
                  {panel === 'eval' && (
                    <div className="rounded-[10px] border border-[#E7E5E4] bg-[#FFFFFF] p-3 text-[12px] space-y-1.5">
                      <div className="font-[550] text-[#111111]">Evaluation</div>
                      <div className="text-[#6B6B6B] tabular-nums">
                        Evaluation from {cm.trained_samples} runs in records.
                      </div>
                      <div className="mono text-[11px] text-[#111111]">
                        Confusion Matrix: TP {cmx.tp ?? 0} | FP {cmx.fp ?? 0} | TN {cmx.tn ?? 0} | FN {cmx.fn ?? 0}
                      </div>
                      <div className="mono text-[11px] text-[#6B6B6B]">
                        Accuracy: {formatPct(cm.accuracy)} | F1: {formatPct(cm.f1_score)}
                      </div>
                    </div>
                  )}

                  {/* Inline Predict Box matching Page 10 */}
                  {panel === 'predict' && (
                    <div className="rounded-[10px] border border-[#E7E5E4] bg-[#FFFFFF] p-3 space-y-2.5 text-[12px]">
                      <div className="font-[550] text-[#111111]">Predict — {cm.name}</div>
                      <select
                        value={selectedPipe[cm.id] || pipelines[0] || ''}
                        onChange={(e) => setSelectedPipe((prev) => ({ ...prev, [cm.id]: e.target.value }))}
                        className="input-field py-2 text-[12px]"
                      >
                        {pipelines.length === 0 && <option value="">No pipelines available</option>}
                        {pipelines.map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={busyId === `predict:${cm.id}` || pipelines.length === 0}
                        onClick={() => runPredict(cm.id)}
                        className="btn-base btn-primary btn-sm"
                      >
                        {busyId === `predict:${cm.id}` ? 'Calculating...' : 'Calculate risk'}
                      </button>
                      {pred && (
                        <div className="rounded-[8px] border border-[#E7E5E4] bg-[#FAFAF8] p-2.5 text-[12px] text-[#111111]">
                          Output: {pred.summary}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Inline Version History Box matching Page 10 */}
                  {panel === 'history' && (
                    <div className="rounded-[10px] border border-[#E7E5E4] bg-[#FFFFFF] p-3 space-y-2 text-[12px]">
                      <div className="font-[550] text-[#111111]">Version history</div>
                      {hist.length === 0 ? (
                        <p className="text-[11px] text-[#6B6B6B]">No training events recorded yet.</p>
                      ) : (
                        hist.map((h) => {
                          const ver = h.metadata?.version || cm.version;
                          return (
                            <div key={h.id} className="flex items-center justify-between gap-2 border-t border-[#E7E5E4] pt-2">
                              <div>
                                <div className="mono font-[550] text-[#111111]">{ver}</div>
                                <div className="mono text-[10px] text-[#6B6B6B]">{formatTimestamp(h.created_at)}</div>
                              </div>
                              <button
                                type="button"
                                disabled={busyId === `rollback:${cm.id}`}
                                onClick={() => rollbackModel(cm.id, ver)}
                                className="btn-base btn-secondary btn-sm"
                              >
                                Rollback
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add Model Modal */}
      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/40 p-4">
          <form onSubmit={createModel} className="card-panel w-full max-w-[440px] space-y-4">
            <div className="flex items-start justify-between">
              <h2 className="h2">Add Model</h2>
              <button type="button" onClick={() => setAddOpen(false)} className="btn-base btn-secondary btn-sm">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                Model Name
              </label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Release Failure Guard"
                className="input-field"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                Architecture
              </label>
              <select
                value={newType}
                onChange={(e) => setNewType(e.target.value as typeof newType)}
                className="input-field"
              >
                <option value="Heuristic">Heuristic</option>
                <option value="Regression">Regression</option>
                <option value="Classifier">Classifier</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#6B6B6B]">
                Description
              </label>
              <textarea rows={2} value={newDesc} onChange={(e) => setNewDesc(e.target.value)} className="input-field" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAddOpen(false)} className="btn-base btn-secondary btn-sm">
                Cancel
              </button>
              <button type="submit" disabled={busyId === 'create'} className="btn-base btn-primary btn-sm">
                Add Model
              </button>
            </div>
          </form>
        </div>
      )}
    </Layout>
  );
}
