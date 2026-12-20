import { apiClient } from '../api/client';
import { useState, type FormEvent } from 'react';
import type { CollectionPointSummary, ShelterNeedItem } from '../api/client';

type Lang = 'en' | 'hi' | 'es' | 'fr';

interface SamChatbotProps {
  assistant?: boolean;
  task?: string;
  points: CollectionPointSummary[];
  needs: ShelterNeedItem[];
}

interface ChatMessage {
  id: string;
  sender: 'sam' | 'user';
  text: string;
}

const COPY: Record<
  Lang,
  {
    title: string;
    greeting: string;
    placeholder: string;
    send: string;
    openBtn: string;
    stockReply: (bundles: number, pts: number) => string;
    needsReply: (items: number) => string;
    leaseReply: string;
    defaultReply: string;
  }
> = {
  en: {
    title: 'Sam the Saviour',
    greeting:
      'Hi! I am Sam the Saviour. Ask me about available bundles, shelter needs, or lease extensions.',
    placeholder: 'Ask Sam anything...',
    send: 'Send',
    openBtn: '💬 Sam the Saviour',
    stockReply: (b, p) =>
      `There are currently ${b} available bundle(s) across ${p} collection point(s).`,
    needsReply: (i) =>
      `Shelters currently have ${i} open item(s) needed. Check the Home or Map view to prioritize urgent needs.`,
    leaseReply:
      'Check the pickup deadline in My deliveries. Choose Request more time before it expires.',
    defaultReply:
      'I can help with live stock, shelter needs, routes, and lease alarms. Try asking about "stock", "needs", or "lease"!',
  },
  hi: {
    title: 'सैम द सेवियर (Sam the Saviour)',
    greeting: 'नमस्ते! मैं सैम द सेवियर हूँ। मुझसे उपलब्ध बंडल, शेल्टर की ज़रूरतों या लीज़ बढ़ाने के बारे में पूछें।',
    placeholder: 'सैम से कुछ भी पूछें...',
    send: 'भेजें',
    openBtn: '💬 सैम द सेवियर',
    stockReply: (b, p) => `अभी ${p} कलेक्शन पॉइंट पर ${b} बंडल उपलब्ध हैं।`,
    needsReply: (i) => `शेल्टर में अभी ${i} आइटम की आवश्यकता है। प्राथमिकता देखने के लिए होम या मैप व्यू देखें।`,
    leaseReply: 'क्लेम की लीज़ 45 मिनट की होती है। आप My Route या अलार्म बैनर से लीज़ बढ़ा सकते हैं।',
    defaultReply:
      'मैं लाइव स्टॉक, शेल्टर की ज़रूरतों, रूट और लीज़ अलार्म में मदद कर सकता हूँ। "stock", "needs" या "lease" पूछें!',
  },
  es: {
    title: 'Sam el Salvador (Sam the Saviour)',
    greeting:
      '¡Hola! Soy Sam the Saviour. Pregúntame sobre paquetes disponibles, necesidades de refugios o extensiones.',
    placeholder: 'Pregunta a Sam...',
    send: 'Enviar',
    openBtn: '💬 Sam the Saviour',
    stockReply: (b, p) =>
      `Actualmente hay ${b} paquete(s) disponible(s) en ${p} punto(s) de recolección.`,
    needsReply: (i) =>
      `Los refugios necesitan ${i} artículo(s) actualmente. Revisa la vista de Inicio o Mapa.`,
    leaseReply:
      'Las reservas duran 45 minutos. Puedes extenderlas desde Mi Ruta o la alerta de vencimiento.',
    defaultReply:
      'Puedo ayudarte con inventario, necesidades, rutas y alertas. ¡Pregunta por "stock", "needs" o "lease"!',
  },
  fr: {
    title: 'Sam le Sauveur (Sam the Saviour)',
    greeting:
      'Bonjour ! Je suis Sam the Saviour. Posez-moi des questions sur les stocks, les besoins ou les délais.',
    placeholder: 'Demandez à Sam...',
    send: 'Envoyer',
    openBtn: '💬 Sam the Saviour',
    stockReply: (b, p) =>
      `Il y a actuellement ${b} lot(s) disponible(s) dans ${p} point(s) de collecte.`,
    needsReply: (i) =>
      `Les refuges ont besoin de ${i} article(s) actuellement. Consultez l'accueil ou la carte.`,
    leaseReply:
      'Les réservations durent 45 minutes. Prolongez-les depuis Mon Itinéraire ou la bannière d’alerte.',
    defaultReply:
      'Je peux vous aider avec le stock, les besoins, les itinéraires et les alertes. Demandez "stock", "needs" ou "lease" !',
  },
};

export function SamChatbot({ points, needs, task, assistant }: SamChatbotProps) {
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
  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed) return;

    setInput('');
    let lower = trimmed.toLowerCase();
    if (assistant && useModel) {
      try {
        const r = await apiClient.action('assistant', { question: trimmed }, crypto.randomUUID());
        if (r.intent !== 'unknown') lower = String(r.intent);
      } catch {
        /* Local keyword routing stays available when the model is offline. */
      }
    }
    const totalBundles = points.reduce((sum, p) => sum + p.availableCount, 0);
    const totalNeeds = needs.reduce((sum, n) => sum + n.openQty, 0);

    let reply = t.defaultReply;
    if (/urgent|critical|urgente|critique/.test(lower))
      reply =
        needs
          .filter((n) => n.urgency === 'CRITICAL')
          .map((n) => n.shelterName + ' · ' + n.openQty + ' × ' + n.category)
          .join(' / ') || t.needsReply(0);
    else if (/route|task|delivery|pickup|livraison|ruta|entrega|मार्ग/.test(lower) && task) {
      reply = task;
    } else if (
      lower.includes('stock') ||
      lower.includes('bundle') ||
      lower.includes('स्टॉक') ||
      lower.includes('paquete')
    ) {
      reply = t.stockReply(totalBundles, points.length);
    } else if (
      lower.includes('need') ||
      lower.includes('shelter') ||
      lower.includes('जरूरत') ||
      lower.includes('refugio')
    ) {
      reply = t.needsReply(totalNeeds);
    } else if (
      lower.includes('lease') ||
      lower.includes('alarm') ||
      lower.includes('time') ||
      lower.includes('लीज़')
    ) {
      reply = task ?? t.leaseReply;
    }

    setMessages((prev) => [
      ...prev,
      { id: crypto.randomUUID(), sender: 'user', text: trimmed },
      { id: crypto.randomUUID(), sender: 'sam', text: reply },
    ]);
  };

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
        width: 'min(340px, 90vw)',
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

      <div
        style={{
          padding: '0.75rem',
          height: '240px',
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
              maxWidth: '85%',
              fontSize: '0.85rem',
            }}
          >
            {m.text}
          </div>
        ))}
      </div>

      {assistant && (
        <label>
          <input type="checkbox" checked={useModel} onChange={(e) => optIn(e.target.checked)} /> Send
          questions to Bedrock for intent detection. Omit personal details.
        </label>
      )}
      <form
        onSubmit={handleSend}
        style={{ display: 'flex', gap: '0.4rem', padding: '0.5rem', borderTop: '1px solid #e2e8f0' }}
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={t.placeholder}
          style={{ flex: 1, padding: '0.4rem 0.6rem', borderRadius: '6px', border: '1px solid #cbd5e1' }}
        />
        <button type="submit" className="btn btn-primary">
          {t.send}
        </button>
      </form>
    </aside>
  );
}
