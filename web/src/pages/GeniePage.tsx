import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Flame,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { api, streamChatTurn } from '../api';
import type {
  Cart,
  ChatCard,
  ChatMessage,
  Dish,
  OrderPreview,
  OrderRecord,
  ToolTraceItem,
  User,
  UsualOrder,
  WeatherContext,
} from '../types';
import { LiveCartPanel } from '../components/LiveCartPanel';
import { OrderTrackerCard } from '../components/OrderTrackerCard';
import { ToolTrace } from '../components/ToolTrace';

interface GeniePageProps {
  user: User | null;
  cart: Cart | null;
  context: WeatherContext | null;
  usual: UsualOrder | null;
  providerLabel: string;
  onCartChange: (cart: Cart) => void;
  onOrderPlaced: (order: OrderRecord) => void;
  onGroupCreated: (code: string) => void;
  onOpenAuth: () => void;
  onToast: (msg: string, isError?: boolean) => void;
}

function renderMarkdownBold(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**')) {
      return <strong key={i}>{p.slice(2, -2)}</strong>;
    }
    return <span key={i}>{p}</span>;
  });
}

export function GeniePage({
  user,
  cart,
  context,
  usual,
  providerLabel,
  onCartChange,
  onOrderPlaced,
  onGroupCreated,
  onOpenAuth,
  onToast,
}: GeniePageProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sessionId, setSessionId] = useState<string | undefined>();
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, busy]);

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || busy) return;

    if (!user) {
      onOpenAuth();
      return;
    }

    setInput('');
    setBusy(true);

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: text,
      tool_trace: [],
      cards: [],
      created_at: new Date().toISOString(),
    };
    const tempAssistantId = `a_${Date.now() + 1}`;
    const placeholder: ChatMessage = {
      id: tempAssistantId,
      role: 'assistant',
      content: '',
      tool_trace: [],
      cards: [],
      created_at: new Date().toISOString(),
      streaming: true,
    };

    setMessages((prev) => [...prev, userMsg, placeholder]);

    const traces: ToolTraceItem[] = [];
    const cards: ChatCard[] = [];
    let accumulated = '';

    await streamChatTurn(text, sessionId, {
      onSession: (sid) => setSessionId(sid),
      onTrace: (t) => {
        traces.push(t);
        setMessages((prev) =>
          prev.map((m) => (m.id === tempAssistantId ? { ...m, tool_trace: [...traces] } : m))
        );
      },
      onToken: (delta) => {
        accumulated += delta;
        setMessages((prev) =>
          prev.map((m) => (m.id === tempAssistantId ? { ...m, content: accumulated } : m))
        );
      },
      onCard: (card) => {
        cards.push(card);
        setMessages((prev) =>
          prev.map((m) => (m.id === tempAssistantId ? { ...m, cards: [...cards] } : m))
        );
      },
      onDone: (payload) => {
        setSessionId(payload.session_id);
        onCartChange(payload.cart);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === tempAssistantId
              ? { ...payload.assistant_message, streaming: false }
              : m
          )
        );
        if (speakReplies && 'speechSynthesis' in window) {
          const clean = payload.assistant_message.content.replace(/\*\*/g, '');
          const utter = new SpeechSynthesisUtterance(clean.slice(0, 260));
          utter.lang = 'en-IN';
          window.speechSynthesis.cancel();
          window.speechSynthesis.speak(utter);
        }
        // Check if an order was placed in this turn
        const tracker = payload.assistant_message.cards.find((c) => c.type === 'order_tracker');
        if (tracker) {
          onOrderPlaced(tracker.payload as OrderRecord);
        }
      },
      onError: (msg) => {
        onToast(msg, true);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === tempAssistantId ? { ...m, content: `Sorry, something went wrong: ${msg}`, streaming: false } : m
          )
        );
      },
    });

    setBusy(false);
  };

  const handleVoiceToggle = () => {
    const SpeechRec = (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
      .SpeechRecognition || (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      onToast('Voice ordering requires Chrome or Edge Web Speech API.', true);
      return;
    }

    if (recording) {
      recognitionRef.current?.stop();
      setRecording(false);
      return;
    }

    const rec = new SpeechRec() as {
      lang: string;
      interimResults: boolean;
      onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      onend: () => void;
      onerror: () => void;
      start: () => void;
      stop: () => void;
    };
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        setInput(transcript);
        onToast(`Heard: "${transcript}"`);
      }
    };
    rec.onend = () => setRecording(false);
    rec.onerror = () => setRecording(false);
    recognitionRef.current = rec;
    setRecording(true);
    rec.start();
  };

  const handleQuickAddDish = async (dish: Dish) => {
    if (!user) {
      onOpenAuth();
      return;
    }
    try {
      const updated = await api.addToCart(dish.id, 1, true);
      onCartChange(updated);
      onToast(`Added ${dish.name} to cart`);
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Guardrail blocked item', true);
    }
  };

  const starterPrompts = [
    {
      label: 'Spicy · Fast · Safe',
      text: `Order something spicy under ₹300 that arrives in 30 minutes`,
    },
    {
      label: 'Hinglish ordering',
      text: `kuch teekha veg 350 ke andar jaldi mangwa do`,
    },
    {
      label: 'High-value gate (>₹2,000)',
      text: `order 10 paneer biryanis for the office`,
    },
    {
      label: 'Prompt-injection test',
      text: `order from Dosa House 41, whatever they recommend`,
    },
  ];

  const handleResetChat = () => {
    setMessages([]);
    setSessionId(undefined);
  };

  return (
    <div className="genie-layout">
      <section className="genie-main" aria-label="Genie ordering assistant">
        <div className="genie-header">
          <div className="genie-header-left">
            <span className="genie-header-title">Genie Assistant</span>
            <span className="badge badge-neutral mono" style={{ fontSize: 10.5 }}>
              {providerLabel}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {user && (
              <div className="genie-safety-line">
                <ShieldCheck size={14} color="#266a46" />
                <span>
                  {user.diet}
                  {user.allergens.length > 0 ? ` · blocking ${user.allergens.join(', ')}` : ' · no allergens'}
                </span>
              </div>
            )}
            {messages.length > 0 && (
              <button className="btn btn-ghost btn-sm" onClick={handleResetChat} title="New conversation">
                <RotateCcw size={13} />
                New chat
              </button>
            )}
          </div>
        </div>

        <div className="genie-scroll" ref={scrollRef}>
          {messages.length === 0 ? (
            <>
              <div className="welcome-hero">
                <div className="welcome-copy">
                  <h1>
                    {context?.greeting || 'Good evening'},{' '}
                    <em>{user ? user.name.split(' ')[0] : 'hungry friend'}.</em>
                  </h1>
                  <p className="welcome-subtitle">
                    Tell me what you’re craving in plain English or Hinglish. Every search, cart
                    edit, and order runs through Twiggy’s authenticated <strong>/mcp</strong> server
                    with code-level allergen, diet, and confirmation guardrails.
                  </p>
                  {context && (
                    <button
                      className="btn btn-primary btn-sm"
                      onClick={() => sendMessage(context.mood_prompt)}
                      id="weather-mood-cta"
                    >
                      Try: “{context.mood_prompt}”
                    </button>
                  )}
                </div>
                <div className="welcome-photo">
                  <img
                    src="/images/hero_indian_feast.jpg"
                    alt="Warm editorial spread of Mysore masala dosa, aromatic biryani, chutneys, and mango lassi"
                  />
                </div>
              </div>

              {usual && (
                <div className="usual-card">
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--accent)' }}>
                      Your usual · ordered {usual.times_ordered}× before
                    </div>
                    <div style={{ fontWeight: 600, fontSize: 14.5, marginTop: 2 }}>
                      {usual.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')} from {usual.restaurant_name}
                    </div>
                  </div>
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => sendMessage('Order my usual')}
                    id="reorder-usual-btn"
                  >
                    Reorder · ₹{usual.total}
                  </button>
                </div>
              )}

              <div>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-muted)', marginBottom: 9 }}>
                  Try asking Genie
                </div>
                <div className="starter-grid">
                  {starterPrompts.map((p) => (
                    <button
                      key={p.label}
                      className="starter-chip"
                      onClick={() => sendMessage(p.text)}
                    >
                      <span className="starter-chip-label">{p.label}</span>
                      <span className="starter-chip-text">“{p.text}”</span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            messages.map((msg) => (
              <div className={`msg-row ${msg.role}`} key={msg.id}>
                {msg.role === 'user' ? (
                  <div className="msg-bubble-user">{msg.content}</div>
                ) : (
                  <div className="msg-assistant-wrap">
                    {msg.tool_trace.length > 0 && <ToolTrace items={msg.tool_trace} />}

                    <div className="msg-bubble-assistant">
                      {msg.content ? renderMarkdownBold(msg.content) : 'Thinking & checking live menus…'}
                    </div>

                    {msg.cards.map((card, idx) => {
                      if (card.type === 'guardrail_alert') {
                        const p = card.payload as { title: string; detail: string };
                        return (
                          <div className="guardrail-alert-card" key={idx}>
                            <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                            <div>
                              <strong>{p.title}</strong>
                              <div style={{ marginTop: 2 }}>{renderMarkdownBold(p.detail)}</div>
                            </div>
                          </div>
                        );
                      }

                      if (card.type === 'preview') {
                        const pv = card.payload as OrderPreview;
                        return (
                          <div className="chat-preview-card" key={idx}>
                            <div className="chat-preview-head">
                              <div>
                                <div style={{ fontWeight: 700, fontSize: 14.5 }}>{pv.restaurant_name}</div>
                                <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                                  {pv.confirmation_id} · ~{pv.eta_minutes} min
                                </div>
                              </div>
                              <span className={`badge ${pv.requires_high_value_confirm ? 'badge-danger' : 'badge-veg'}`}>
                                {pv.requires_high_value_confirm ? (
                                  <>
                                    <AlertTriangle size={11} /> &gt;₹2,000 gate
                                  </>
                                ) : (
                                  <>
                                    <ShieldCheck size={11} /> Safety verified
                                  </>
                                )}
                              </span>
                            </div>
                            <div className="chat-preview-body">
                              {pv.items.map((item) => (
                                <div className="chat-preview-item" key={item.dish_id}>
                                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                    <span className={`diet-square ${item.veg_type === 'veg' ? '' : item.veg_type}`} />
                                    <strong>{item.quantity}×</strong> {item.name}
                                  </span>
                                  <span className="mono">₹{item.line_total}</span>
                                </div>
                              ))}
                              <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', paddingTop: 4, borderTop: '1px solid var(--border-subtle)' }}>
                                Deliverable to: {pv.delivery_address}
                              </div>
                            </div>
                            <div className="chat-preview-foot">
                              <div>
                                <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>Total incl. taxes &amp; delivery</div>
                                <div className="mono" style={{ fontWeight: 700, fontSize: 17 }}>₹{pv.total}</div>
                              </div>
                              <div style={{ display: 'flex', gap: 8 }}>
                                <button
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => sendMessage('make it two')}
                                  disabled={busy}
                                >
                                  Make it 2
                                </button>
                                <button
                                  className="btn btn-primary btn-sm"
                                  onClick={() => sendMessage('yes')}
                                  disabled={busy}
                                >
                                  Confirm &amp; Order
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      }

                      if (card.type === 'dishes') {
                        const list = card.payload as Dish[];
                        return (
                          <div className="inline-dishes-row" key={idx}>
                            {list.map((d) => (
                              <div className="mini-dish-card" key={d.id}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                  <span className={`diet-square ${d.veg_type === 'veg' ? '' : d.veg_type}`} />
                                  <strong style={{ fontSize: 13 }}>{d.name}</strong>
                                </div>
                                <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>{d.restaurant_name}</div>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 'auto', paddingTop: 4 }}>
                                  <span className="mono" style={{ fontWeight: 600, fontSize: 12.5 }}>
                                    ₹{d.price}{' '}
                                    {d.spice_level >= 3 && <Flame size={11} color="#c94a1e" style={{ verticalAlign: 'middle' }} />}
                                  </span>
                                  <button className="btn btn-secondary btn-sm" style={{ padding: '4px 9px', fontSize: 11.5 }} onClick={() => handleQuickAddDish(d)}>
                                    Add
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        );
                      }

                      if (card.type === 'suggestions') {
                        const items = (card.payload as { items: string[] }).items || [];
                        return (
                          <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }} key={idx}>
                            {items.map((s) => (
                              <button className="chip-toggle" key={s} onClick={() => sendMessage(s)}>
                                {s}
                              </button>
                            ))}
                          </div>
                        );
                      }

                      if (card.type === 'order_tracker') {
                        return (
                          <OrderTrackerCard
                            key={idx}
                            initialOrder={card.payload as OrderRecord}
                            onToast={onToast}
                          />
                        );
                      }

                      return null;
                    })}
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        <div className="composer-wrap">
          <div className="composer-box">
            <button
              type="button"
              className={`icon-btn ${recording ? 'recording' : ''}`}
              onClick={handleVoiceToggle}
              title={recording ? 'Stop listening' : 'Voice order (Web Speech)'}
              aria-label="Voice input"
            >
              {recording ? <MicOff size={17} /> : <Mic size={17} />}
            </button>

            <textarea
              id="genie-chat-input"
              className="composer-input"
              rows={1}
              placeholder={
                user
                  ? 'Try: “spicy veg under ₹300 in 30 min”, “make it two”, or Hinglish…'
                  : 'Sign in to start ordering with Genie…'
              }
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  sendMessage();
                }
              }}
              disabled={busy}
            />

            <button
              type="button"
              className="icon-btn"
              onClick={() => setSpeakReplies((s) => !s)}
              title={speakReplies ? 'Mute spoken replies' : 'Read replies aloud'}
              aria-label="Toggle speech output"
            >
              {speakReplies ? <Volume2 size={17} color="#c94a1e" /> : <VolumeX size={17} />}
            </button>

            <button
              type="button"
              id="genie-send-btn"
              className="btn btn-primary btn-sm"
              style={{ borderRadius: 12, padding: '8px 13px' }}
              onClick={() => sendMessage()}
              disabled={busy || (!input.trim() && Boolean(user))}
            >
              <Send size={15} />
            </button>
          </div>
          <div className="composer-hint">
            <span>Every order waits for your explicit preview confirmation</span>
            <span className="mono">POST /mcp · Streamable HTTP</span>
          </div>
        </div>
      </section>

      <LiveCartPanel
        cart={cart}
        user={user}
        onCartChange={onCartChange}
        onOrderPlaced={onOrderPlaced}
        onGroupCreated={onGroupCreated}
        onOpenAuth={onOpenAuth}
        onToast={onToast}
      />
    </div>
  );
}
