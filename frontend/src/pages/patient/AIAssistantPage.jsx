import { useState, useEffect, useRef, useCallback } from 'react';
import {
  Bot, Send, Sparkles, AlertCircle, Loader,
  FileText, ChevronDown, X, Plus, Lock,
} from 'lucide-react';
import AppLayout   from '../../components/layout/AppLayout';
import { useAuth } from '../../context/AuthContext';
import { useDocuments } from '../../hooks/useDocuments';
import { chatWithAI }   from '../../utils/aiApi';
import './AIAssistantPage.css';

// ── Suggested questions ───────────────────────────────────────────────────
const SUGGESTIONS_NO_REPORT = [
  'What is a CBC blood test?',
  'What does TSH measure?',
  'What is haemoglobin?',
  'What are normal cholesterol levels?',
  'What is LFT and what does it check?',
];

const SUGGESTIONS_WITH_REPORT = [
  'Explain my report in simple terms.',
  'Which values are abnormal?',
  'What do the flagged results mean?',
  'Are any results concerning?',
  'What is the reference range for each test?',
];

// ── Helpers ───────────────────────────────────────────────────────────────
function formatDocType(t) {
  const map = {
    prescription: 'Prescription',
    blood_report: 'Blood Report',
    xray:         'X-Ray / Imaging',
    discharge:    'Discharge Summary',
    other:        'Document',
  };
  return map[t] || 'Document';
}

// ── Component ─────────────────────────────────────────────────────────────
export default function AIAssistantPage() {
  const { user } = useAuth();
  const { documents, loading: docsLoading, fetchDocuments } = useDocuments();

  // Chat state
  const [messages,    setMessages]    = useState([]);       // {role, content, error?}
  const [input,       setInput]       = useState('');
  const [sending,     setSending]     = useState(false);

  // Report context
  const [selectedId,  setSelectedId]  = useState('');
  const [showPicker,  setShowPicker]  = useState(false);

  const bottomRef   = useRef(null);
  const inputRef    = useRef(null);
  const pickerRef   = useRef(null);

  // Load documents once
  useEffect(() => {
    if (user?.id) fetchDocuments(user.id);
  }, [user?.id, fetchDocuments]);

  // Auto-scroll to latest message
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  // Close picker on outside click
  useEffect(() => {
    function onOutside(e) {
      if (pickerRef.current && !pickerRef.current.contains(e.target)) {
        setShowPicker(false);
      }
    }
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const selectedDoc = documents.find(d => d.id === selectedId) || null;

  // Build history array for the backend (last 10 turns, alternating roles)
  function buildHistory() {
    // All messages except the last user message (which we send as `message`)
    return messages
      .filter(m => !m.error)
      .slice(-20)                            // keep last 20 bubbles = 10 turns
      .slice(0, -1)                          // drop the latest (sent as `message`)
      .map(m => ({ role: m.role, content: m.content }));
  }

  // Send a message
  const sendMessage = useCallback(async (text) => {
    const trimmed = (text || input).trim();
    if (!trimmed || sending) return;

    // Append user bubble immediately
    const userMsg = { role: 'user', content: trimmed };
    setMessages(prev => [...prev, userMsg]);
    setInput('');
    setSending(true);

    // Build the full message list including this new user message,
    // then extract history = everything except this latest user message
    const history = messages
      .filter(m => !m.error)
      .slice(-19)
      .map(m => ({ role: m.role, content: m.content }));

    const result = await chatWithAI({
      message:  trimmed,
      history,
      recordId: selectedId || null,
    });

    if (result.success) {
      setMessages(prev => [...prev, { role: 'assistant', content: result.reply }]);
    } else {
      setMessages(prev => [...prev, {
        role:    'assistant',
        content: result.error || 'Something went wrong. Please try again.',
        error:   true,
      }]);
    }

    setSending(false);
    inputRef.current?.focus();
  }, [input, sending, messages, selectedId]);

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  }

  function clearChat() {
    setMessages([]);
    setInput('');
  }

  const suggestions = selectedDoc ? SUGGESTIONS_WITH_REPORT : SUGGESTIONS_NO_REPORT;
  const showEmpty   = messages.length === 0 && !sending;

  return (
    <AppLayout role="patient" title="AI Assistant">
      <div className="aia">

        {/* ── Page header ── */}
        <div className="aia__header">
          <div>
            <h2 className="aia__title">AI Medical Assistant</h2>
            <p className="aia__subtitle">
              Ask questions about your medical reports or general health topics.
              Answers are based on your uploaded documents.
            </p>
          </div>
          {messages.length > 0 && (
            <button className="aia__clear-btn" onClick={clearChat} title="New chat">
              <Plus size={14} />
              New chat
            </button>
          )}
        </div>

        {/* ── Report selector ── */}
        <div className="aia__context-bar" ref={pickerRef}>
          <span className="aia__context-label">Report context:</span>

          <button
            className={`aia__report-btn${selectedDoc ? ' aia__report-btn--active' : ''}`}
            onClick={() => setShowPicker(p => !p)}
            disabled={docsLoading}
          >
            <FileText size={13} />
            <span>
              {docsLoading
                ? 'Loading…'
                : selectedDoc
                  ? selectedDoc.document_name
                  : 'None — general questions'
              }
            </span>
            <ChevronDown size={13} className={`aia__chevron${showPicker ? ' aia__chevron--open' : ''}`} />
          </button>

          {selectedDoc && (
            <button
              className="aia__clear-report"
              onClick={() => setSelectedId('')}
              title="Clear report selection"
            >
              <X size={12} />
            </button>
          )}

          {/* Dropdown */}
          {showPicker && (
            <div className="aia__picker">
              <button
                className={`aia__picker-item${!selectedId ? ' aia__picker-item--selected' : ''}`}
                onClick={() => { setSelectedId(''); setShowPicker(false); }}
              >
                <span className="aia__picker-name">None — general questions</span>
              </button>
              {documents.length === 0 && (
                <div className="aia__picker-empty">No reports uploaded yet.</div>
              )}
              {documents.map(d => (
                <button
                  key={d.id}
                  className={`aia__picker-item${selectedId === d.id ? ' aia__picker-item--selected' : ''}`}
                  onClick={() => { setSelectedId(d.id); setShowPicker(false); }}
                >
                  <span className="aia__picker-name">{d.document_name}</span>
                  <span className="aia__picker-type">{formatDocType(d.document_type)}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* ── Chat window ── */}
        <div className="aia__chat">

          {/* Empty state */}
          {showEmpty && (
            <div className="aia__empty">
              <div className="aia__empty-icon"><Bot size={28} /></div>
              <p className="aia__empty-title">
                {selectedDoc ? `Ask about "${selectedDoc.document_name}"` : 'Ask me anything'}
              </p>
              <p className="aia__empty-hint">
                {selectedDoc
                  ? 'I have your report\'s extracted data ready. Try one of the suggestions below.'
                  : 'Select a report above for specific analysis, or ask a general medical question.'
                }
              </p>
            </div>
          )}

          {/* Messages */}
          <div className="aia__messages">
            {messages.map((m, i) => (
              <div
                key={i}
                className={`aia__bubble-wrap aia__bubble-wrap--${m.role}`}
              >
                {m.role === 'assistant' && (
                  <div className="aia__avatar">
                    <Sparkles size={14} />
                  </div>
                )}
                <div className={`aia__bubble aia__bubble--${m.role}${m.error ? ' aia__bubble--error' : ''}`}>
                  {m.error && <AlertCircle size={13} className="aia__error-icon" />}
                  {/* Render line breaks in AI replies */}
                  {m.content.split('\n').map((line, li) => (
                    line.trim()
                      ? <p key={li} className="aia__bubble-line">{line}</p>
                      : <br key={li} />
                  ))}
                </div>
              </div>
            ))}

            {/* Typing indicator */}
            {sending && (
              <div className="aia__bubble-wrap aia__bubble-wrap--assistant">
                <div className="aia__avatar"><Sparkles size={14} /></div>
                <div className="aia__bubble aia__bubble--assistant aia__bubble--typing">
                  <span /><span /><span />
                </div>
              </div>
            )}
          </div>

          <div ref={bottomRef} />
        </div>

        {/* ── Suggestions ── */}
        {showEmpty && (
          <div className="aia__suggestions">
            <p className="aia__suggestions-label">Suggested questions</p>
            <div className="aia__suggestions-list">
              {suggestions.map(q => (
                <button
                  key={q}
                  className="aia__suggestion-chip"
                  onClick={() => sendMessage(q)}
                  disabled={sending}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* ── Input bar ── */}
        <div className="aia__input-bar">
          <textarea
            ref={inputRef}
            className="aia__input"
            placeholder={
              selectedDoc
                ? `Ask about "${selectedDoc.document_name}"…`
                : 'Ask a medical question…'
            }
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            disabled={sending}
          />
          <button
            className="aia__send-btn"
            onClick={() => sendMessage()}
            disabled={sending || !input.trim()}
            title="Send message"
          >
            {sending
              ? <Loader size={16} className="aia__send-spinner" />
              : <Send size={16} />
            }
          </button>
        </div>

        {/* ── Disclaimer ── */}
        <div className="aia__disclaimer">
          <Lock size={12} />
          <span>
            MediVault AI answers from your uploaded reports only. It does not diagnose
            diseases, prescribe medication or replace professional medical advice.
            Always consult a qualified healthcare professional for medical decisions.
          </span>
        </div>
      </div>
    </AppLayout>
  );
}
