import { useEffect, useState } from 'react';
import { Layout } from '../components/Layout';
import { api, formatDuration } from '../lib/api';

type TeammateId = 'failure_explainer' | 'optimizer' | 'log_analyst' | 'release_guard';

interface RunSummary {
  id: string;
  external_id: string;
  pipeline: string;
  project_name: string;
  provider: string;
  status: string;
  duration_s: number | null;
  started_at: string | null;
}

interface TranscriptEntry {
  role: 'user' | 'assistant';
  text: string;
}

const TEAMMATES: Array<{ id: TeammateId; label: string; desc: string; greeting: string }> = [
  {
    id: 'failure_explainer',
    label: 'Failure Explainer',
    desc: 'Explains failed runs with stage, error and fix.',
    greeting: 'Hi, I am Failure Explainer. Paste a failed run ID or pick a failed run, and I will explain what failed and how to fix it.',
  },
  {
    id: 'optimizer',
    label: 'Optimizer',
    desc: 'Suggests faster, cheaper pipeline changes.',
    greeting: 'Ask me where duration bottlenecks exist across your recorded workflow stages.',
  },
  {
    id: 'log_analyst',
    label: 'Log Analyst',
    desc: 'Summarizes logs by stage.',
    greeting: 'Pick a run to inspect extracted errors, exit codes, and stack trace snippets from cached logs.',
  },
  {
    id: 'release_guard',
    label: 'Release Helper',
    desc: 'Release checklist and readiness.',
    greeting: 'Ask about recent 24-hour stability, active runs, and deployment readiness across this workspace.',
  },
];

const QUICK_CHIPS = [
  'Explain last failed run',
  'Why did Deploy fail?',
  'How to fix Test failure?',
];

export function TeammatesPage() {
  const [selectedTeammate, setSelectedTeammate] = useState<TeammateId>('failure_explainer');
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [selectedRunId, setSelectedRunId] = useState('');
  const [externalId, setExternalId] = useState('');
  const [question, setQuestion] = useState('');
  const [transcript, setTranscript] = useState<Record<TeammateId, TranscriptEntry[]>>({
    failure_explainer: [{ role: 'assistant', text: TEAMMATES[0].greeting }],
    optimizer: [{ role: 'assistant', text: TEAMMATES[1].greeting }],
    log_analyst: [{ role: 'assistant', text: TEAMMATES[2].greeting }],
    release_guard: [{ role: 'assistant', text: TEAMMATES[3].greeting }],
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ items: RunSummary[] }>('/api/runs?limit=50')
      .then((res) => setRuns(res.items || []))
      .catch(() => undefined);
  }, []);

  const currentSpec = TEAMMATES.find((t) => t.id === selectedTeammate) ?? TEAMMATES[0];

  async function askTeammate(promptText: string) {
    const q = promptText.trim();
    if (!q && !selectedRunId && !externalId.trim()) return;
    const displayUser = q || `Explain run ${externalId.trim() || selectedRunId}`;
    setBusy(true);
    setError(null);
    setQuestion('');
    setTranscript((prev) => ({
      ...prev,
      [selectedTeammate]: [...prev[selectedTeammate], { role: 'user', text: displayUser }],
    }));

    try {
      const payload = await api.post<{ answer: string }>('/api/teammates/ask', {
        teammate: selectedTeammate,
        run_id: selectedRunId || undefined,
        external_id: externalId.trim() || undefined,
        question: q || 'Explain root cause and remediation.',
      });
      setTranscript((prev) => ({
        ...prev,
        [selectedTeammate]: [...prev[selectedTeammate], { role: 'assistant', text: payload.answer }],
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Teammate request failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Layout
      eyebrow="AI TEAMMATES"
      title="AI Teammates"
      subtitle="Assistants explain records only. Counts and evidence come directly from recorded runs in this workspace."
    >
      <div className="grid gap-[18px] lg:grid-cols-[260px_1fr]">
        {/* Left Teammate List matching Page 11 */}
        <div className="card-panel space-y-2.5 self-start">
          <div className="text-[12px] font-[550] text-[#111111]">Choose a teammate</div>
          {TEAMMATES.map((tm) => {
            const active = tm.id === selectedTeammate;
            return (
              <button
                key={tm.id}
                type="button"
                onClick={() => setSelectedTeammate(tm.id)}
                className={`w-full rounded-[11px] border p-3 text-left ${
                  active ? 'border-[#111111] bg-[#F7F7F5]' : 'border-[#E7E5E4] bg-[#FFFFFF] hover:bg-[#FAFAF8]'
                }`}
              >
                <div className="text-[13px] font-[550] text-[#111111]">{tm.label}</div>
                <div className="mt-0.5 text-[11px] text-[#6B6B6B]">{tm.desc}</div>
              </button>
            );
          })}
        </div>

        {/* Right Interactive Console matching Page 11 */}
        <div className="card-panel space-y-4">
          {selectedTeammate === 'failure_explainer' && (
            <div className="rounded-[11px] border border-[#E7E5E4] bg-[#FAFAF8] p-4 space-y-3">
              <div className="text-[13px] font-[550] text-[#111111]">Failure Explainer - Failed Run ID</div>
              <div className="flex flex-wrap gap-2.5">
                <input
                  type="text"
                  value={externalId}
                  onChange={(e) => setExternalId(e.target.value)}
                  placeholder="Enter failed pipeline run ID, e.g. RUN-123"
                  className="input-field flex-1 min-w-[200px]"
                />
                <select
                  value={selectedRunId}
                  onChange={(e) => setSelectedRunId(e.target.value)}
                  className="input-field w-auto min-w-[180px]"
                >
                  <option value="">Select a failed run</option>
                  {runs.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.pipeline} ({r.status} · {formatDuration(r.duration_s)})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => askTeammate(question || 'Explain this run')}
                  className="btn-base btn-primary btn-sm"
                >
                  Explain
                </button>
              </div>
            </div>
          )}

          <div>
            <div className="mb-2 text-[12px] font-medium text-[#6B6B6B]">Chat with {currentSpec.label}</div>
            <div className="max-h-[300px] space-y-2.5 overflow-y-auto rounded-[11px] border border-[#E7E5E4] bg-[#FAFAF8] p-4">
              {transcript[selectedTeammate].map((m, idx) => (
                <div
                  key={idx}
                  className={`rounded-[10px] border p-3 text-[13px] leading-[1.6] ${
                    m.role === 'user' ? 'border-[#111111] bg-[#FFFFFF]' : 'border-[#E7E5E4] bg-[#FFFFFF]'
                  }`}
                >
                  <span className="mono mr-2 text-[11px] font-semibold uppercase text-[#6B6B6B]">
                    {m.role === 'user' ? 'You:' : `${currentSpec.label}:`}
                  </span>
                  <span className="whitespace-pre-wrap text-[#111111]">{m.text}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {QUICK_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={busy}
                onClick={() => askTeammate(chip)}
                className="btn-base btn-secondary btn-sm"
              >
                {chip}
              </button>
            ))}
          </div>

          {error && (
            <div className="rounded-[11px] border border-[#111111] bg-[#FAFAF8] p-3 text-[12px] text-[#111111]">
              {error}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              askTeammate(question);
            }}
            className="flex gap-2.5"
          >
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask your teammate about a pipeline, run or failure"
              className="input-field flex-1"
            />
            <button type="submit" disabled={busy || !question.trim()} className="btn-base btn-primary">
              {busy ? 'Thinking...' : 'Send'}
            </button>
          </form>
        </div>
      </div>
    </Layout>
  );
}
