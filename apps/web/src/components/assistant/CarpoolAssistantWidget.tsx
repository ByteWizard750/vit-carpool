import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Bot, MessageCircleQuestion, RotateCcw, Send, Sparkles, X } from 'lucide-react';
import { AssistantChatResponseDto } from '@vit-carpool/contracts';

interface ChatItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  source?: 'faq' | 'ai' | 'guardrail';
}

const STARTER_QUESTIONS = [
  'How do Shared Cabs work?',
  'What if there are no exact rides for my stop?',
  'Where do I find my Boarding OTP?',
  'What if the final cab fare changes?',
];

const WELCOME_MESSAGE: ChatItem = {
  id: 'welcome',
  role: 'assistant',
  content:
    'Hi! I am the **VIT Carpool Assistant**. Ask me anything about rides, **Shared Cabs**, verification, **Boarding OTPs**, fare splitting, or safety.',
  source: 'faq',
};

function renderFormattedText(text: string): React.ReactNode {
  const lines = text.split('\n');
  return lines.map((line, lineIdx) => {
    const parts = line.split(/(\*\*[^*]+\*\*)/g);
    return (
      <React.Fragment key={lineIdx}>
        {parts.map((part, idx) =>
          part.startsWith('**') && part.endsWith('**') ? (
            <strong key={idx}>{part.slice(2, -2)}</strong>
          ) : (
            <React.Fragment key={idx}>{part}</React.Fragment>
          ),
        )}
        {lineIdx < lines.length - 1 && <br />}
      </React.Fragment>
    );
  });
}

export const CarpoolAssistantWidget: React.FC = () => {
  const location = useLocation();
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<ChatItem[]>([WELCOME_MESSAGE]);
  const [suggestedQuestions, setSuggestedQuestions] = useState<string[]>(STARTER_QUESTIONS);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 768 : false,
  );
  const listEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth <= 768);
    const onOpenAssistant = () => setIsOpen(true);
    window.addEventListener('resize', onResize);
    window.addEventListener('app:open_assistant', onOpenAssistant);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('app:open_assistant', onOpenAssistant);
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen, loading]);

  // Hide on admin routes, live full-screen ride tracking map, and chat composer
  if (
    location.pathname.startsWith('/admin') ||
    location.pathname.includes('/track') ||
    location.pathname.startsWith('/messages')
  ) {
    return null;
  }

  const sendQuestion = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || loading) return;

    const userItem: ChatItem = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: trimmed,
    };

    const history = messages
      .filter((m) => m.id !== 'welcome')
      .slice(-6)
      .map((m) => ({ role: m.role, content: m.content.slice(0, 600) }));

    setMessages((prev) => [...prev, userItem]);
    setInput('');
    setError(null);
    setLoading(true);

    try {
      const token = localStorage.getItem('vit_auth_token');
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const res = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          message: trimmed,
          history,
          currentRoute: location.pathname,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data?.message || 'Unable to reach the assistant right now. Please try again.',
        );
      }

      const payload = data as AssistantChatResponseDto;
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: payload.reply,
          source: payload.source,
        },
      ]);
      if (Array.isArray(payload.suggestedQuestions) && payload.suggestedQuestions.length > 0) {
        setSuggestedQuestions(payload.suggestedQuestions);
      }
    } catch (err: any) {
      setError(err?.message || 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendQuestion(input);
  };

  const handleReset = () => {
    setMessages([WELCOME_MESSAGE]);
    setSuggestedQuestions(STARTER_QUESTIONS);
    setError(null);
  };

  const launcherBottom = isMobile
    ? 'calc(var(--bottom-nav-height, 64px) + 12px + env(safe-area-inset-bottom, 0px))'
    : '24px';

  return (
    <>
      {!isOpen && (
        <button
          type="button"
          id="btn-open-assistant"
          onClick={() => setIsOpen(true)}
          aria-label="Open VIT Carpool Help Assistant"
          style={{
            position: 'fixed',
            right: isMobile ? '12px' : '24px',
            bottom: launcherBottom,
            zIndex: 45,
            display: 'inline-flex',
            alignItems: 'center',
            gap: isMobile ? '6px' : '8px',
            padding: isMobile ? '8px 12px' : '11px 16px',
            borderRadius: '999px',
            border: '1px solid #1d4ed8',
            background: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)',
            color: '#ffffff',
            fontWeight: 600,
            fontSize: isMobile ? '0.8rem' : '0.85rem',
            boxShadow: '0 8px 24px rgba(37, 99, 235, 0.35)',
            cursor: 'pointer',
          }}
        >
          <MessageCircleQuestion size={isMobile ? 16 : 18} />
          <span>Help</span>
        </button>
      )}

      {isOpen && (
        <div
          id="assistant-drawer"
          role="dialog"
          aria-label="VIT Carpool Assistant"
          style={{
            position: 'fixed',
            right: isMobile ? '12px' : '24px',
            left: isMobile ? '12px' : 'auto',
            bottom: isMobile ? '74px' : '24px',
            width: isMobile ? 'auto' : '370px',
            maxWidth: 'calc(100vw - 24px)',
            height: isMobile ? 'min(72dvh, 500px)' : '520px',
            maxHeight: isMobile ? 'calc(100dvh - 144px)' : 'calc(100vh - 48px)',
            zIndex: 300,
            backgroundColor: '#ffffff',
            borderRadius: '16px',
            border: '1px solid var(--border-light, #e2e8f0)',
            boxShadow: '0 20px 45px rgba(15, 23, 42, 0.22)',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          {/* Header */}
          <div
            style={{
              padding: '12px 14px',
              background: 'linear-gradient(135deg, #1e40af 0%, #2563eb 100%)',
              color: '#ffffff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
              <div
                style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '10px',
                  backgroundColor: 'rgba(255,255,255,0.16)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <Bot size={18} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: '0.92rem', lineHeight: 1.2 }}>
                  VIT Carpool Assistant
                </div>
                <div style={{ fontSize: '0.72rem', opacity: 0.9, display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <Sparkles size={11} />
                  <span>Campus rides, cabs &amp; app help only</span>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              <button
                type="button"
                onClick={handleReset}
                title="Clear conversation"
                aria-label="Clear conversation"
                style={{
                  background: 'rgba(255,255,255,0.15)',
                  border: 'none',
                  color: '#ffffff',
                  borderRadius: '8px',
                  width: '28px',
                  height: '28px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                }}
              >
                <RotateCcw size={14} />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                title="Close assistant"
                aria-label="Close assistant"
                style={{
                  background: 'rgba(255,255,255,0.15)',
                  border: 'none',
                  color: '#ffffff',
                  borderRadius: '8px',
                  width: '28px',
                  height: '28px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                }}
              >
                <X size={15} />
              </button>
            </div>
          </div>

          {/* Message List */}
          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: '12px',
              backgroundColor: '#f8fafc',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            {messages.map((m) => (
              <div
                key={m.id}
                style={{
                  alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
                  maxWidth: '86%',
                  padding: '9px 12px',
                  borderRadius: m.role === 'user' ? '14px 14px 4px 14px' : '14px 14px 14px 4px',
                  backgroundColor:
                    m.role === 'user'
                      ? '#2563eb'
                      : m.source === 'guardrail'
                      ? '#fff7ed'
                      : '#ffffff',
                  color:
                    m.role === 'user'
                      ? '#ffffff'
                      : m.source === 'guardrail'
                      ? '#9a3412'
                      : '#0f172a',
                  border:
                    m.role === 'user'
                      ? 'none'
                      : m.source === 'guardrail'
                      ? '1px solid #fed7aa'
                      : '1px solid #e2e8f0',
                  fontSize: '0.83rem',
                  lineHeight: 1.45,
                  overflowWrap: 'anywhere',
                  wordBreak: 'break-word',
                  boxShadow: '0 1px 2px rgba(15,23,42,0.04)',
                }}
              >
                {renderFormattedText(m.content)}
              </div>
            ))}

            {loading && (
              <div
                aria-label="Assistant is typing"
                style={{
                  alignSelf: 'flex-start',
                  padding: '11px 14px',
                  borderRadius: '14px 14px 14px 4px',
                  backgroundColor: '#ffffff',
                  border: '1px solid #e2e8f0',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  boxShadow: '0 1px 2px rgba(15,23,42,0.04)',
                }}
              >
                <style>{`
                  @keyframes vitAssistantBounce {
                    0%, 80%, 100% { transform: translateY(0); opacity: 0.4; }
                    40% { transform: translateY(-4px); opacity: 1; }
                  }
                `}</style>
                {[0, 1, 2].map((idx) => (
                  <span
                    key={idx}
                    style={{
                      width: '7px',
                      height: '7px',
                      borderRadius: '50%',
                      backgroundColor: '#2563eb',
                      display: 'inline-block',
                      animation: `vitAssistantBounce 1.1s infinite ease-in-out`,
                      animationDelay: `${idx * 0.16}s`,
                    }}
                  />
                ))}
              </div>
            )}

            {error && (
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: '8px',
                  backgroundColor: '#fef2f2',
                  border: '1px solid #fecaca',
                  color: '#b91c1c',
                  fontSize: '0.78rem',
                }}
              >
                {error}
              </div>
            )}

            {/* Quick Suggestion Chips */}
            {!loading && suggestedQuestions.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '2px' }}>
                {suggestedQuestions.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => sendQuestion(q)}
                    style={{
                      padding: '5px 10px',
                      borderRadius: '999px',
                      border: '1px solid #cbd5e1',
                      backgroundColor: '#ffffff',
                      color: '#1e40af',
                      fontSize: '0.74rem',
                      fontWeight: 500,
                      cursor: 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}

            <div ref={listEndRef} />
          </div>

          {/* Input Bar */}
          <form
            onSubmit={handleSubmit}
            style={{
              padding: '10px',
              backgroundColor: '#ffffff',
              borderTop: '1px solid #e2e8f0',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={400}
              placeholder="Ask about rides, shared cabs, OTP..."
              aria-label="Ask VIT Carpool Assistant"
              disabled={loading}
              style={{
                flex: 1,
                padding: '9px 12px',
                borderRadius: '10px',
                border: '1px solid #cbd5e1',
                fontSize: '0.84rem',
                outline: 'none',
              }}
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              aria-label="Send question"
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '10px',
                border: 'none',
                backgroundColor: loading || !input.trim() ? '#94a3b8' : '#2563eb',
                color: '#ffffff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: loading || !input.trim() ? 'not-allowed' : 'pointer',
                flexShrink: 0,
              }}
            >
              <Send size={15} />
            </button>
          </form>
        </div>
      )}
    </>
  );
};
