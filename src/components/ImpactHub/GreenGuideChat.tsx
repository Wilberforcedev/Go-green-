import { FormEvent, useEffect, useRef, useState } from 'react';
import { Bot, Leaf, MessageCircle, Send, X } from 'lucide-react';

type ChatMessage = { id: number; role: 'guide' | 'visitor'; text: string };

const suggestions = [
  'How do I join an event?',
  'How do Green Points work?',
  'How should I sort waste?',
];

function getGuideReply(question: string): string {
  const text = question.toLowerCase();

  if (/point|reward|cash|score/.test(text)) {
    return 'Green Points are a participation record, not cash. In the shared community hub, an organizer confirms attendance after the activity. The sample reward cards are ideas only, not live offers.';
  }
  if (/cancel|withdraw|leave.*event/.test(text)) {
    return 'Sign in, open Community & Learning, and use “Cancel registration” under My registrations. You can cancel before the event starts; confirmed attendance cannot be cancelled.';
  }
  if (/join|register|sign.?up|event|activity/.test(text)) {
    return 'Browse activities in Community & Learning, sign in or create a participant account, then choose “Register for activity.” Shared registration needs the Python service to be configured by the site operator.';
  }
  if (/check.?in|attend|attendance|organizer/.test(text)) {
    return 'An organizer can check in registered participants after an activity starts. Organizers need an account created with the private invite code configured by the service operator.';
  }
  if (/recycl|waste|sort|plastic|compost|rubbish/.test(text)) {
    return 'Separate food scraps, clean recyclables, and residual waste. Keep recyclable materials dry and check which materials local collectors accept.';
  }
  if (/wetland|swamp|river|stream|waterway|biodiversity/.test(text)) {
    return 'Keep rubbish and harmful chemicals out of wetlands and waterways. Wetlands support wildlife and help store floodwater; join a local restoration activity to learn what is appropriate for that site.';
  }
  if (/tree|seedling|planting|forest/.test(text)) {
    return 'Choose species that are suitable for the local site, protect young trees from damage, and monitor them through dry periods. Ask the activity organizer how planted seedlings will be cared for.';
  }
  if (/solar|energy|battery|electric/.test(text)) {
    return 'Start by listing the appliances and their power needs. Use compatible solar equipment and have electrical wiring checked by a qualified installer.';
  }
  if (/water|leak|tap|save/.test(text)) {
    return 'Check taps and storage tanks for leaks, use water carefully during dry periods, and keep rubbish and chemicals away from drains and streams.';
  }
  if (/hello|hi\b|hey\b|good morning|good afternoon/.test(text)) {
    return 'Hello! I can help with community events, Green Points, waste sorting, wetlands, tree care, solar safety, and water conservation. What would you like to know?';
  }

  return 'I do not have a reliable answer for that yet. Try asking about event registration, cancellations, check-in, Green Points, waste, wetlands, trees, solar, or water. For event-specific details, contact the local organizer.';
}

export default function GreenGuideChat() {
  const [isOpen, setIsOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: 0, role: 'guide', text: 'Hi, I’m Green Guide. Ask me about activities, Green Points, or practical environmental actions.' },
  ]);
  const nextId = useRef(1);
  const messageList = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messageList.current?.scrollTo({ top: messageList.current.scrollHeight, behavior: 'smooth' });
  }, [messages, isOpen]);

  const sendQuestion = (question: string) => {
    const text = question.trim();
    if (!text) return;
    const visitorMessage: ChatMessage = { id: nextId.current++, role: 'visitor', text };
    const guideMessage: ChatMessage = { id: nextId.current++, role: 'guide', text: getGuideReply(text) };
    setMessages((current) => [...current, visitorMessage, guideMessage].slice(-41));
    setDraft('');
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    sendQuestion(draft);
  };

  return <div className="fixed bottom-24 right-5 z-[60] flex flex-col items-end sm:right-6">
    {isOpen && <section role="dialog" aria-label="Green Guide chat" className="mb-3 flex h-[min(34rem,calc(100dvh-8rem))] w-[min(23rem,calc(100vw-2.5rem))] flex-col overflow-hidden rounded-2xl border border-green-900/20 bg-white shadow-2xl dark:border-gray-700 dark:bg-gray-900">
      <header className="flex items-center justify-between gap-3 bg-[#173d2d] px-4 py-3 text-white">
        <div className="flex items-center gap-3"><span className="rounded-xl bg-lime-300/15 p-2 text-lime-200"><Bot size={20} /></span><div><h2 className="font-extrabold">Green Guide</h2><p className="text-xs text-green-50/75">Community and environment help</p></div></div>
        <button type="button" onClick={() => setIsOpen(false)} aria-label="Close Green Guide" className="rounded-lg p-2 hover:bg-white/10"><X size={18} /></button>
      </header>

      <div ref={messageList} className="flex-1 space-y-3 overflow-y-auto bg-slate-50 p-4 dark:bg-gray-950" aria-live="polite" aria-relevant="additions text">
        {messages.map((message) => <div key={message.id} className={`flex ${message.role === 'visitor' ? 'justify-end' : 'justify-start'}`}>
          <p className={`max-w-[88%] rounded-2xl px-3 py-2.5 text-sm leading-5 ${message.role === 'visitor' ? 'rounded-br-md bg-green-800 text-white' : 'rounded-bl-md border border-slate-200 bg-white text-slate-700 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200'}`}>{message.text}</p>
        </div>)}
        {messages.length === 1 && <div className="flex flex-wrap gap-2">{suggestions.map((suggestion) => <button key={suggestion} type="button" onClick={() => sendQuestion(suggestion)} className="rounded-full border border-green-200 bg-white px-3 py-2 text-left text-xs font-semibold text-green-900 hover:bg-green-50 dark:border-green-900 dark:bg-gray-900 dark:text-green-100 dark:hover:bg-green-950/40">{suggestion}</button>)}</div>}
      </div>

      <form onSubmit={handleSubmit} className="flex items-center gap-2 border-t border-slate-200 bg-white p-3 dark:border-gray-800 dark:bg-gray-900">
        <label className="sr-only" htmlFor="green-guide-message">Ask Green Guide a question</label>
        <input id="green-guide-message" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Ask a question…" maxLength={500} className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-green-700 dark:border-gray-700 dark:bg-gray-950" />
        <button type="submit" disabled={!draft.trim()} aria-label="Send message" className="rounded-xl bg-green-800 p-2.5 text-white hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50"><Send size={17} /></button>
      </form>
      <p className="bg-white px-4 pb-3 text-[10px] leading-4 text-slate-500 dark:bg-gray-900 dark:text-gray-400">Quick guide, not a substitute for advice from a local organizer or qualified professional.</p>
    </section>}
    <button type="button" onClick={() => setIsOpen((open) => !open)} aria-expanded={isOpen} aria-label={isOpen ? 'Close Green Guide' : 'Chat with Green Guide'} className="flex items-center gap-2 rounded-full bg-green-800 px-4 py-3 font-bold text-white shadow-lg transition hover:-translate-y-0.5 hover:bg-green-700 focus:outline-none focus:ring-4 focus:ring-green-300 dark:bg-lime-300 dark:text-green-950 dark:hover:bg-lime-200">
      {isOpen ? <X size={19} /> : <MessageCircle size={19} />}<span>{isOpen ? 'Close chat' : 'Ask Green Guide'}</span><Leaf size={15} className="text-lime-200 dark:text-green-800" />
    </button>
  </div>;
}
