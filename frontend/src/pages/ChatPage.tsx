import { useCallback, useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Layout } from '../components/Layout';
import { api } from '../lib/api';

interface ChatMessage {
  id: string;
  thread_id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
}

interface ChatThread {
  thread_id: string;
  message_count: number;
  last_message_at: string;
  first_prompt: string | null;
}

const SUGGESTIONS = [
  'Why did this pipeline fail?',
  'Which stage took the longest?',
  'Which pipelines have not been used for 30 days?',
  'Which projects have repeated failures?',
];

export function ChatPage() {
  const [threadId, setThreadId] = useState('default');
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [contextLine, setContextLine] = useState('Answers use only real records in this workspace.');
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async (tid: string) => {
    setLoading(true);
    try {
      const [msgs, tList, ov] = await Promise.all([
        api.get<ChatMessage[]>(`/api/chat?thread_id=${encodeURIComponent(tid)}`),
        api.get<ChatThread[]>('/api/chat/threads'),
        api.get<{ stats: { total_runs: number; total_pipelines: number; total_projects: number } }>('/api/overview'),
      ]);
      setMessages(Array.isArray(msgs) ? msgs : []);
      setThreads(Array.isArray(tList) ? tList : []);
      if (ov?.stats) {
        setContextLine(
          `Context: ${ov.stats.total_runs} runs, ${ov.stats.total_pipelines} pipelines, ${ov.stats.total_projects} projects in records. Answers use only these records.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load chat');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData(threadId);
  }, [loadData, threadId]);

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setError(null);
    setInput('');
    try {
      await api.post('/api/chat', { thread_id: threadId, message: trimmed });
      await loadData(threadId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send');
      setInput(trimmed);
    } finally {
      setSending(false);
    }
  }

  function startNewChat() {
    const nextId = `chat-${Date.now()}`;
    setThreadId(nextId);
    setMessages([]);
  }

  async function clearThread() {
    try {
      await api.del(`/api/chat?thread_id=${encodeURIComponent(threadId)}`);
      await loadData(threadId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to clear thread');
    }
  }

  return (
    <Layout eyebrow="AI CHAT" title="AI Chat">
      <div className="grid gap-[18px] lg:grid-cols-[260px_1fr]">
        {/* Left Chat History + Suggested Questions matching Page 12 */}
        <div className="space-y-4">
          <div className="card-panel space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-[550] text-[#111111]">Chat history</span>
              <button type="button" onClick={clearThread} className="text-[#6B6B6B] hover:text-[#111111]" title="Clear current">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => setThreadId('default')}
              className={`btn-base btn-sm w-full justify-start ${
                threadId === 'default' ? 'btn-primary' : 'btn-secondary'
              }`}
            >
              Pipeline questions
            </button>
            {threads
              .filter((t) => t.thread_id !== 'default')
              .map((t) => (
                <button
                  key={t.thread_id}
                  type="button"
                  onClick={() => setThreadId(t.thread_id)}
                  className={`btn-base btn-sm w-full justify-start truncate ${
                    threadId === t.thread_id ? 'btn-primary' : 'btn-secondary'
                  }`}
                >
                  {t.first_prompt ? t.first_prompt.slice(0, 28) : t.thread_id}
                </button>
              ))}
            <button type="button" onClick={startNewChat} className="btn-base btn-secondary btn-sm w-full">
              New chat
            </button>
          </div>

          <div className="card-panel space-y-2">
            <div className="text-[12px] font-medium text-[#6B6B6B]">Suggested questions</div>
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                disabled={sending}
                onClick={() => sendMessage(s)}
                className="w-full rounded-[10px] border border-[#E7E5E4] bg-[#FFFFFF] px-3 py-2 text-left text-[12px] text-[#111111] hover:bg-[#F7F7F5]"
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        {/* Right Conversation Box matching Page 12 */}
        <div className="card-panel flex min-h-[480px] flex-col justify-between space-y-4">
          <div>
            <div className="mb-3 text-[12px] text-[#6B6B6B]">{contextLine}</div>
            <div className="space-y-2.5 max-h-[380px] overflow-y-auto">
              {loading ? (
                <div className="py-10 text-center text-[13px] text-[#6B6B6B]">Loading conversation...</div>
              ) : messages.length === 0 ? (
                <div className="rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] p-6 text-[13px] text-[#6B6B6B]">
                  Ask about any recorded pipeline run, slowest stage, or dormant workflow.
                </div>
              ) : (
                messages.map((m) => (
                  <div key={m.id} className="rounded-[10px] border border-[#E7E5E4] bg-[#FAFAF8] px-4 py-3 text-[13px]">
                    <span className="font-[550] text-[#6B6B6B] mr-1.5">
                      {m.role === 'user' ? 'user:' : 'assistant:'}
                    </span>
                    <span className="whitespace-pre-wrap text-[#111111]">{m.content}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="space-y-2">
            {error && (
              <div className="rounded-[11px] border border-[#111111] bg-[#FAFAF8] p-3 text-[12px] text-[#111111]">
                {error}
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage(input);
              }}
              className="flex gap-2.5"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask about a pipeline, run, or dormant pipeline"
                className="input-field flex-1"
              />
              <button type="submit" disabled={sending || !input.trim()} className="btn-base btn-primary">
                {sending ? 'Sending...' : 'Send'}
              </button>
            </form>
          </div>
        </div>
      </div>
    </Layout>
  );
}
