'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  CalendarClock,
  FileText,
  FolderHeart,
  Lock,
  MessageSquare,
  PhoneCall,
  Pill,
  Send,
  ShieldAlert,
  User,
} from 'lucide-react';
import {
  detectDefaultCountryCode,
  EMERGENCY_DIRECTORIES,
} from '@/lib/domain/emergency-numbers';
import { PageHeader } from '@/components/ui/primitives';

interface AssistantLink {
  label: string;
  href: string;
}

interface AssistantItem {
  kind: 'appointment' | 'reminder' | 'medicine' | 'folder' | 'file';
  title: string;
  subtitle: string;
  meta?: string;
  href: string;
}

interface AssistantReply {
  intent: string;
  tone: 'default' | 'emergency' | 'safety' | 'guide';
  title: string;
  message: string;
  items: AssistantItem[];
  steps: string[];
  links: AssistantLink[];
  emergency?: {
    countryName: string | null;
    guessedFromTimezone: boolean;
    sourceLabel?: string;
    sourceUrl?: string;
    helplines: Array<{ label: string; number: string; purpose: string }>;
  };
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text?: string;
  reply?: AssistantReply;
  error?: string;
}

const STARTER_PROMPTS = [
  'When is my next appointment?',
  'When is my next medicine reminder?',
  'Show my reminders for tomorrow',
  'Where are my blood test reports?',
  'How do I create a folder?',
  'How do I restore a deleted file?',
];

const ITEM_ICON = {
  appointment: CalendarClock,
  reminder: Pill,
  medicine: Pill,
  folder: FolderHeart,
  file: FileText,
};

export function AssistantClient({
  profileName,
  timeZone,
}: {
  profileName: string;
  timeZone: string;
}) {
  const [countryCode, setCountryCode] = useState('IN');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setCountryCode(detectDefaultCountryCode());
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, busy]);

  async function sendMessage(rawText: string) {
    const text = rawText.trim();
    if (!text || busy) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      role: 'user',
      text,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setBusy(true);

    try {
      const res = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, countryCode }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            error: data?.error || 'Could not reach the assistant right now. Please try again.',
          },
        ]);
        return;
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          role: 'assistant',
          reply: data as AssistantReply,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          error: 'Network error while checking your MediNexora records.',
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Personal Assistant"
        title="MediNexora Assistant"
        description={
          <>
            Retrieving records for <strong>{profileName}</strong> ({timeZone}). Your questions and
            medical records stay inside MediNexora — never sent to external AI providers.
          </>
        }
        actions={
          <div className="flex items-center gap-2 rounded-xl border border-[#d9d2c5] bg-white px-3 py-1.5">
            <label htmlFor="assistant-country" className="text-[11px] font-semibold text-[#486581]">
              Emergency country
            </label>
            <select
              id="assistant-country"
              value={countryCode}
              onChange={(e) => setCountryCode(e.target.value)}
              className="bg-transparent text-xs font-semibold text-[#102a43] focus:outline-none"
            >
              {EMERGENCY_DIRECTORIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        }
      />

      {/* Explicit 3-Role Boundary Strip */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-[#e4dfd5] bg-white p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-teal-800">
            1. Your Records
          </p>
          <p className="mt-1 text-xs leading-relaxed text-[#486581]">
            Next appointment, medicine reminders, active schedules, and folder/report search.
          </p>
        </div>
        <div className="rounded-2xl border border-[#e4dfd5] bg-white p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-[#102a43]">
            2. Website Guide
          </p>
          <p className="mt-1 text-xs leading-relaxed text-[#486581]">
            Step-by-step instructions and troubleshooting for uploads, reminders, 2FA, and sharing.
          </p>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-900">
            3. Safety Boundary
          </p>
          <p className="mt-1 text-xs leading-relaxed text-amber-950">
            Never diagnoses or prescribes medicines. Urgent symptoms immediately show emergency numbers.
          </p>
        </div>
      </div>

      {/* Chat Surface */}
      <div className="flex min-h-[460px] flex-col overflow-hidden rounded-2xl border border-[#e4dfd5] bg-white shadow-[0_4px_18px_rgba(16,42,67,0.05)]">
        <div className="flex-1 space-y-4 overflow-y-auto p-5 sm:p-6">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center py-8 text-center">
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#102a43] text-white">
                <MessageSquare className="h-6 w-6" aria-hidden="true" />
              </span>
              <h2 className="mt-4 text-base font-semibold text-[#102a43]">
                How can I help with {profileName}&apos;s MediNexora account?
              </h2>
              <p className="mt-1 max-w-md text-xs text-[#486581]">
                Ask a natural question about your appointments, reminders, folders, or how to use
                the website.
              </p>

              <div className="mt-5 flex max-w-2xl flex-wrap justify-center gap-2">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => sendMessage(prompt)}
                    className="rounded-full border border-[#d9d2c5] bg-[#faf8f4] px-3.5 py-2 text-xs font-medium text-[#102a43] transition hover:border-teal-600/40 hover:bg-[#eefaf7]"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m) =>
              m.role === 'user' ? (
                <div key={m.id} className="flex justify-end gap-2.5">
                  <div className="max-w-[82%] rounded-2xl rounded-tr-sm bg-[#102a43] px-4 py-2.5 text-sm text-white">
                    {m.text}
                  </div>
                  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#e6eef5] text-[#102a43]">
                    <User className="h-4 w-4" aria-hidden="true" />
                  </span>
                </div>
              ) : (
                <div key={m.id} className="flex items-start gap-2.5">
                  <span
                    className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                      m.reply?.tone === 'emergency'
                        ? 'bg-[#b42318] text-white'
                        : m.reply?.tone === 'safety'
                          ? 'bg-amber-600 text-white'
                          : 'bg-[#eefaf7] text-teal-800'
                    }`}
                  >
                    {m.reply?.tone === 'emergency' ? (
                      <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                    ) : m.reply?.tone === 'safety' ? (
                      <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Bot className="h-4 w-4" aria-hidden="true" />
                    )}
                  </span>

                  <div
                    className={`max-w-[88%] space-y-3 rounded-2xl rounded-tl-sm border p-4 text-sm ${
                      m.error
                        ? 'border-red-200 bg-[#fef3f2] text-[#b42318]'
                        : m.reply?.tone === 'emergency'
                          ? 'border-red-300 bg-[#fef3f2] text-[#7a271a]'
                          : m.reply?.tone === 'safety'
                            ? 'border-amber-200 bg-amber-50 text-amber-950'
                            : 'border-[#e4dfd5] bg-[#faf8f4] text-[#102a43]'
                    }`}
                  >
                    {m.error && <p>{m.error}</p>}

                    {m.reply && (
                      <>
                        <div>
                          <p className="font-semibold">{m.reply.title}</p>
                          <p className="mt-1 leading-relaxed">{m.reply.message}</p>
                        </div>

                        {m.reply.emergency && m.reply.emergency.helplines.length > 0 && (
                          <div className="grid gap-2 sm:grid-cols-2">
                            {m.reply.emergency.helplines.map((h) => (
                              <div
                                key={`${h.number}-${h.label}`}
                                className="flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-white p-3"
                              >
                                <div className="min-w-0">
                                  <p className="truncate text-xs font-semibold text-[#102a43]">
                                    {h.label}
                                  </p>
                                  <p className="font-mono text-lg font-bold text-[#b42318]">
                                    {h.number}
                                  </p>
                                </div>
                                <a
                                  href={`tel:${h.number}`}
                                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#b42318] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#912018]"
                                >
                                  <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
                                  Call
                                </a>
                              </div>
                            ))}
                          </div>
                        )}

                        {m.reply.items.length > 0 && (
                          <ul className="space-y-2">
                            {m.reply.items.map((item, idx) => {
                              const Icon = ITEM_ICON[item.kind] ?? FileText;
                              return (
                                <li key={`${item.href}-${idx}`}>
                                  <Link
                                    href={item.href}
                                    className="flex items-center justify-between gap-3 rounded-xl border border-[#e4dfd5] bg-white px-3.5 py-2.5 transition hover:border-teal-600/40"
                                  >
                                    <div className="flex min-w-0 items-center gap-2.5">
                                      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#eefaf7] text-teal-800">
                                        <Icon className="h-4 w-4" aria-hidden="true" />
                                      </span>
                                      <div className="min-w-0">
                                        <p className="truncate text-sm font-semibold text-[#102a43]">
                                          {item.title}
                                        </p>
                                        <p className="truncate text-xs text-[#486581]">
                                          {item.subtitle}
                                        </p>
                                        {item.meta && (
                                          <p className="text-[11px] font-medium text-teal-800">
                                            {item.meta}
                                          </p>
                                        )}
                                      </div>
                                    </div>
                                    <ArrowRight
                                      className="h-4 w-4 shrink-0 text-[#486581]"
                                      aria-hidden="true"
                                    />
                                  </Link>
                                </li>
                              );
                            })}
                          </ul>
                        )}

                        {m.reply.steps.length > 0 && (
                          <ol className="list-decimal space-y-1.5 pl-5 text-xs leading-relaxed sm:text-sm">
                            {m.reply.steps.map((step, i) => (
                              <li key={i}>{step}</li>
                            ))}
                          </ol>
                        )}

                        {m.reply.links.length > 0 && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {m.reply.links.map((link) => (
                              <Link
                                key={`${link.href}-${link.label}`}
                                href={link.href}
                                className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                                  m.reply?.tone === 'emergency'
                                    ? 'bg-[#b42318] text-white hover:bg-[#912018]'
                                    : 'border border-[#d9d2c5] bg-white text-[#102a43] hover:bg-[#eefaf7]'
                                }`}
                              >
                                {link.label}
                                <ArrowRight className="h-3 w-3" aria-hidden="true" />
                              </Link>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              ),
            )
          )}

          {busy && (
            <div className="flex items-center gap-2 text-xs text-[#486581]">
              <Bot className="h-4 w-4 animate-pulse text-teal-700" aria-hidden="true" />
              Checking your MediNexora records...
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Input Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage(input);
          }}
          className="border-t border-[#e4dfd5] bg-[#faf8f4] p-3.5 sm:p-4"
        >
          <div className="flex items-center gap-2.5">
            <label htmlFor="assistant-input" className="sr-only">
              Ask your MediNexora Assistant
            </label>
            <input
              id="assistant-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={500}
              placeholder="Ask about your appointments, reminders, folders, or how to use MediNexora..."
              className="flex-1 rounded-xl border border-[#d9d2c5] bg-white px-4 py-2.5 text-sm text-[#102a43] placeholder:text-[#829ab1]"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#102a43] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#1d3e5e] disabled:opacity-50"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </div>
          <p className="mt-2 flex items-center gap-1.5 text-[11px] text-[#627d98]">
            <Lock className="h-3 w-3" aria-hidden="true" />
            Private on-server retrieval under Row Level Security. Not a substitute for medical advice.
          </p>
        </form>
      </div>
    </div>
  );
}
