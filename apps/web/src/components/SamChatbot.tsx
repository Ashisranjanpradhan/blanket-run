import { apiClient } from '../api/client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { answerSam, type SamData } from './samAnswers';

type Lang = 'en' | 'hi' | 'es' | 'fr';

interface SamChatbotProps extends SamData {
  synced: number;
  stale: boolean;
  refresh: () => Promise<void>;
}

interface ChatMessage {
  id: string;
  sender: 'sam' | 'user';
  text: string;
  question?: string;
  intent?: string;
  language?: Lang;
}

const COPY: Record<
  Lang,
  {
    title: string;
    greeting: string;
    placeholder: string;
    send: string;
    openBtn: string;
    leaseReply: string;
    defaultReply: string;
  }
> = {
  en: {
    title: 'Sam the Savior',
    greeting:
      'Hi! I am Sam the Savior. Ask about stock, urgent needs, deliveries or alerts. Answers update with the dashboard.',
    placeholder: 'Ask Sam anything...',
    send: 'Send',
    openBtn: '💬 Sam the Savior',
    leaseReply:
      'Check the pickup deadline in My deliveries. Choose Request more time before it expires.',
    defaultReply:
      'Try “Latest updates”, “Critical needs”, “Stock”, “Matches”, “My deliveries”, “History”, “Alerts”, “Capacity”, “Hours” or “How do I donate?” I can explain actions but cannot perform them.',
  },
  hi: {
    title: 'सैम द सेवियर (Sam the Savior)',
    greeting: 'नमस्ते! मैं सैम द सेवियर हूँ। मुझसे उपलब्ध बंडल, शेल्टर की ज़रूरतों या लीज़ बढ़ाने के बारे में पूछें।',
    placeholder: 'सैम से कुछ भी पूछें...',
    send: 'भेजें',
    openBtn: '💬 सैम द सेवियर',
    leaseReply: 'Deliveries में समय सीमा से पहले Request more time चुनें।',
    defaultReply:
      'मैं लाइव स्टॉक, शेल्टर की ज़रूरतों, रूट और लीज़ अलार्म में मदद कर सकता हूँ। "stock", "needs" या "lease" पूछें!',
  },
  es: {
    title: 'Sam el Salvador (Sam the Savior)',
    greeting:
      '¡Hola! Soy Sam the Savior. Pregúntame sobre paquetes disponibles, necesidades de refugios o extensiones.',
    placeholder: 'Pregunta a Sam...',
    send: 'Enviar',
    openBtn: '💬 Sam the Savior',
    leaseReply: 'En Deliveries, elige Request more time antes del vencimiento.',
    defaultReply:
      'Puedo ayudarte con inventario, necesidades, rutas y alertas. ¡Pregunta por "stock", "needs" o "lease"!',
  },
  fr: {
    title: 'Sam le Sauveur (Sam the Savior)',
    greeting:
      'Bonjour ! Je suis Sam the Savior. Posez-moi des questions sur les stocks, les besoins ou les délais.',
    placeholder: 'Demandez à Sam...',
    send: 'Envoyer',
    openBtn: '💬 Sam the Savior',
    leaseReply: 'Dans Deliveries, choisissez Request more time avant l’échéance.',
    defaultReply:
      'Je peux vous aider avec le stock, les besoins, les itinéraires et les alertes. Demandez "stock", "needs" ou "lease" !',
  },
};

export function SamChatbot(props: SamChatbotProps) {
  const { synced, stale, refresh } = props;
  const assistant = props.workspace?.assistant;
  const [busy, setBusy] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [lang, setLang] = useState<Lang>('en');
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: 'init', sender: 'sam', text: COPY.en.greeting },
  ]);

  const t = COPY[lang];

  const handleLangChange = (nextLang: Lang) => {
    setLang(nextLang);
    setMessages((prev) => [
      ...prev,
      { id: crypto.randomUUID(), sender: 'sam', text: COPY[nextLang].greeting },
    ]);
  };

  const [useModel, optIn] = useState(false);
  useEffect(() => {
    const box = log.current;
    if (box && box.lastElementChild instanceof HTMLElement)
      box.scrollTop = box.lastElementChild.offsetTop;
  }, [messages, open]);

  async function ask(question: string) {
    const trimmed = question.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setInput('');
    setMessages((prev) => [
      ...prev.slice(-19),
      { id: crypto.randomUUID(), sender: 'user', text: trimmed },
    ]);
    let intent = '';
    try {
      const updating = refresh();
      if (assistant && useModel) {
        try {
          const r = await apiClient.action('assistant', { question: trimmed }, crypto.randomUUID());
          intent = String(r.intent);
        } catch {
          // Local answers work without the optional classifier.
        }
      }
      await updating;
      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          sender: 'sam',
          text: '',
          question: trimmed,
          intent,
          language: lang,
        },
      ]);
    } finally {
      setBusy(false);
    }
  }
  function handleSend(e: FormEvent) {
    e.preventDefault();
    void ask(input);
  }
  function renderMessage(m: ChatMessage) {
    if (!m.question) return m.text;
    const copy = COPY[m.language ?? lang];
    if (!synced) return 'Waiting for dashboard data.';
    return answerSam(m.question, props, copy.defaultReply, copy.leaseReply, m.intent, m.language);
  }

  if (!open) {
    return (
      <button
        type="button"
        className="btn btn-primary"
        onClick={() => setOpen(true)}
        style={{
          position: 'fixed',
          bottom: '1.25rem',
          right: '1.25rem',
          zIndex: 50,
          borderRadius: '999px',
          boxShadow: '0 4px 14px rgba(0,0,0,0.25)',
        }}
      >
        {t.openBtn}
      </button>
    );
  }

  return (
    <aside
      aria-label={t.title}
      style={{
        position: 'fixed',
        bottom: '1.25rem',
        right: '1.25rem',
        width: 'min(400px, 90vw)',
        maxHeight: 'calc(100dvh - 3rem)',
        maxWidth: 'calc(100vw - 2rem)',
        background: '#ffffff',
        border: '1px solid #cbd5e1',
        borderRadius: '12px',
        boxShadow: '0 10px 28px rgba(0,0,0,0.2)',
        zIndex: 50,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          background: '#0f172a',
          color: '#fff',
          padding: '0.65rem 0.85rem',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '0.5rem',
        }}
      >
        <strong style={{ fontSize: '0.95rem' }}>{t.title}</strong>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
          <select
            aria-label="Chatbot language"
            value={lang}
            onChange={(e) => handleLangChange(e.target.value as Lang)}
            style={{ fontSize: '0.8rem', padding: '0.15rem 0.3rem', borderRadius: '4px' }}
          >
            <option value="en">EN</option>
            <option value="hi">HI</option>
            <option value="es">ES</option>
            <option value="fr">FR</option>
          </select>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close chatbot"
            style={{
              background: 'transparent',
              color: '#fff',
              border: 'none',
              cursor: 'pointer',
              fontSize: '1rem',
            }}
          >
            ✕
          </button>
        </div>
      </div>

      <small
        role="status"
        style={{ padding: '0.4rem 0.75rem', color: stale ? '#9a3412' : '#334155' }}
      >
        {stale
          ? 'Refresh failed · data may be stale'
          : busy
            ? 'Checking for updates…'
            : synced
              ? 'Updated ' + new Date(synced).toLocaleTimeString()
              : 'Waiting for data'}
      </small>
      <div
        ref={log}
        role="log"
        style={{
          position: 'relative',
          padding: '0.75rem',
          height: '300px',
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.5rem',
          background: '#f8fafc',
        }}
      >
        {messages.map((m) => (
          <div
            key={m.id}
            style={{
              alignSelf: m.sender === 'user' ? 'flex-end' : 'flex-start',
              background: m.sender === 'user' ? '#0284c7' : '#e2e8f0',
              color: m.sender === 'user' ? '#fff' : '#0f172a',
              padding: '0.45rem 0.7rem',
              borderRadius: '10px',
              maxWidth: '92%',
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
              fontSize: '0.85rem',
            }}
          >
            {renderMessage(m)}
          </div>
        ))}
      </div>

      {lang === 'en' && (
        <div style={{ display: 'flex', gap: '0.3rem', padding: '0.45rem', flexWrap: 'wrap' }}>
          {[
            'Updates',
            'Stock',
            'Critical needs',
            ...(props.workspace ? ['Deliveries', 'Alerts'] : ['Hours']),
          ].map((q) => (
            <button
              type="button"
              className="btn"
              style={{ padding: '0.3rem', fontSize: '0.78rem' }}
              key={q}
              disabled={busy}
              onClick={() => void ask(q)}
            >
              {q}
            </button>
          ))}
        </div>
      )}
      {assistant && (
        <label>
          <input type="checkbox" checked={useModel} onChange={(e) => optIn(e.target.checked)} />{' '}
          Send questions to Bedrock for intent detection. Omit personal details.
        </label>
      )}
      <form
        onSubmit={handleSend}
        style={{
          display: 'flex',
          gap: '0.4rem',
          padding: '0.5rem',
          borderTop: '1px solid #e2e8f0',
        }}
      >
        <input
          type="text"
          maxLength={500}
          aria-label="Ask Sam"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={t.placeholder}
          style={{
            minWidth: 0,
            flex: 1,
            padding: '0.4rem 0.6rem',
            borderRadius: '6px',
            border: '1px solid #cbd5e1',
          }}
        />
        <button disabled={busy} type="submit" className="btn btn-primary">
          {t.send}
        </button>
      </form>
    </aside>
  );
}
