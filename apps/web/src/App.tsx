import { useState, useRef, useEffect, useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import mammoth from 'mammoth';

type Attachment = {
  name: string;
  mimeType: string;
  kind: 'image' | 'text';
  dataUrl?: string;
  text?: string;
};

type MessagePart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

type Message = {
  role: 'user' | 'assistant' | 'system';
  content: string | MessagePart[];
};

type Conversation = {
  id: string;
  title: string;
  messages: Message[];
  updatedAt: number;
};

// ✅ [LOCAL] Personalidades del bot
type Personality = 'default' | 'dev' | 'teacher' | 'creative' | 'concise';

const PERSONALITY_OPTIONS: { value: Personality; label: string; emoji: string }[] = [
  { value: 'default', label: 'Asistente', emoji: '🤖' },
  { value: 'dev', label: 'Dev', emoji: '👨‍💻' },
  { value: 'teacher', label: 'Profesor', emoji: '🎓' },
  { value: 'creative', label: 'Creativo', emoji: '🎨' },
  { value: 'concise', label: 'Conciso', emoji: '⚡' },
];

// ✅ [LOCAL] Se añadió .pdf y .docx a la lista de extensiones de texto
const TEXT_EXTENSIONS = [
  '.txt', '.md', '.csv', '.json', '.xml', '.html', '.css', '.js', '.jsx',
  '.ts', '.tsx', '.py', '.java', '.c', '.cpp', '.h', '.go', '.rs', '.php',
  '.rb', '.sh', '.yaml', '.yml', '.toml', '.ini', '.log', '.sql', '.pdf', '.docx'
];

const STORAGE_KEY = 'chat-conversations';
const ACTIVE_KEY = 'chat-active-id';
// ✅ [LOCAL] Clave para persistir la personalidad
const PERSONALITY_KEY = 'chat-personality';

function App() {
  // --- Estado de conversaciones ---
  const [conversations, setConversations] = useState<Conversation[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved ? (JSON.parse(saved) as Conversation[]) : [];
    } catch {
      return [];
    }
  });

  const [activeId, setActiveId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ACTIVE_KEY);
    } catch {
      return null;
    }
  });

  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [attachments, setAttachments] = useState<Attachment[]>([]);

  // ✅ [LOCAL] Estado de personalidad con persistencia
  const [personality, setPersonality] = useState<Personality>(() => {
    try {
      const saved = localStorage.getItem(PERSONALITY_KEY) as Personality | null;
      return saved && PERSONALITY_OPTIONS.some((p) => p.value === saved) ? saved : 'default';
    } catch {
      return 'default';
    }
  });

  // ✅ [VERCEL] Estado de salud del backend
  const [health, setHealth] = useState<'checking' | 'ok' | 'error'>('checking');

  // --- UI de búsqueda ---
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  // ✅ [VERCEL] URL base de la API configurable por entorno
  const API_URL = import.meta.env.VITE_API_URL || '';

  // Conversación activa
  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeId) ?? null,
    [conversations, activeId]
  );

  const messages = activeConversation?.messages ?? [];

  // --- Persistencia ---
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations));
    } catch {
      console.warn('No se pudo guardar el historial (límite de cuota)');
    }
  }, [conversations]);

  useEffect(() => {
    try {
      if (activeId) localStorage.setItem(ACTIVE_KEY, activeId);
      else localStorage.removeItem(ACTIVE_KEY);
    } catch {
      // ignorar
    }
  }, [activeId]);

  // ✅ [LOCAL] Persistir personalidad
  useEffect(() => {
    try {
      localStorage.setItem(PERSONALITY_KEY, personality);
    } catch {
      // ignorar
    }
  }, [personality]);

  // Auto-scroll
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  // Auto-expandir textarea
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 200) + 'px';
  }, [input]);

  // ✅ [VERCEL] Health check al cargar
  useEffect(() => {
    fetch(`${API_URL}/api/health`)
      .then((res) => res.json())
      .then((data: { status?: string; gemini?: string }) => {
        setHealth(data.status === 'ok' && data.gemini === 'connected' ? 'ok' : 'error');
      })
      .catch(() => setHealth('error'));
  }, [API_URL]);

  // --- Helpers de archivos ---
  const readAsDataURL = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;

    for (const file of Array.from(files)) {
      const ext = '.' + file.name.split('.').pop()?.toLowerCase();

      if (file.type.startsWith('image/')) {
        const dataUrl = await readAsDataURL(file);
        setAttachments((prev) => [
          ...prev,
          { name: file.name, mimeType: file.type, kind: 'image', dataUrl },
        ]);
        continue;
      }

      // ✅ [LOCAL] CAMBIO PDF: se lee como Data URL (Base64) y se guarda como kind 'image'
      // Gemini procesa PDFs nativamente vía image_url, reutilizando la rama de imágenes.
      if (ext === '.pdf') {
        const dataUrl = await readAsDataURL(file);
        setAttachments((prev) => [
          ...prev,
          { name: file.name, mimeType: 'application/pdf', kind: 'image', dataUrl },
        ]);
        continue;
      }

      if (ext === '.docx') {
        try {
          const arrayBuffer = await file.arrayBuffer();
          const result = await mammoth.extractRawText({ arrayBuffer });
          setAttachments((prev) => [
            ...prev,
            { name: file.name, mimeType: file.type, kind: 'text', text: result.value },
          ]);
        } catch (err) {
          console.error('Error leyendo Word:', err);
        }
        continue;
      }

      if (file.type.startsWith('text/') || TEXT_EXTENSIONS.includes(ext)) {
        const text = await file.text();
        setAttachments((prev) => [
          ...prev,
          { name: file.name, mimeType: file.type || 'text/plain', kind: 'text', text },
        ]);
        continue;
      }

      console.warn(`Tipo de archivo no soportado: ${file.name}`);
    }

    e.target.value = '';
  };

  const removeAttachment = (index: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  // --- Gestión de conversaciones ---
  const createNewConversation = () => {
    const id = crypto.randomUUID();
    const newConv: Conversation = {
      id,
      title: 'Nueva conversación',
      messages: [],
      updatedAt: Date.now(),
    };
    setConversations((prev) => [newConv, ...prev]);
    setActiveId(id);
    setShowSearch(false);
    setSearchQuery('');
  };

  const selectConversation = (id: string) => {
    setActiveId(id);
    setShowSearch(false);
    setSearchQuery('');
  };

  const deleteConversation = (id: string) => {
    setConversations((prev) => prev.filter((c) => c.id !== id));
    if (activeId === id) setActiveId(null);
  };

  // --- Enviar mensaje ---
  const sendMessage = async () => {
    if ((!input.trim() && attachments.length === 0) || isLoading) return;

    let content: string | MessagePart[];

    if (attachments.length > 0) {
      const parts: MessagePart[] = [];
      if (input.trim()) parts.push({ type: 'text', text: input });

      for (const a of attachments) {
        // ✅ [LOCAL] Esta rama ya envía imágenes y PDFs (ambos kind 'image' + dataUrl)
        if (a.kind === 'image' && a.dataUrl) {
          parts.push({ type: 'image_url', image_url: { url: a.dataUrl } });
        } else if (a.kind === 'text' && a.text !== undefined) {
          parts.push({
            type: 'text',
            text: `Contenido del archivo "${a.name}":\n${a.text}`,
          });
        }
      }
      content = parts;
    } else {
      content = input;
    }

    const userMsg: Message = { role: 'user', content };

    // Asegurar que existe una conversación activa
    let currentId = activeId;
    let baseConversations = conversations;

    if (!currentId || !conversations.some((c) => c.id === currentId)) {
      currentId = crypto.randomUUID();
      const newConv: Conversation = {
        id: currentId,
        title: typeof content === 'string' ? content.slice(0, 40) : 'Conversación con archivos',
        messages: [],
        updatedAt: Date.now(),
      };
      baseConversations = [newConv, ...conversations];
      setActiveId(currentId);
    }

    // Actualizar conversación con mensaje del usuario + placeholder asistente
    const updatedConversations = baseConversations.map((c) => {
      if (c.id !== currentId) return c;
      const newMessages = [...c.messages, userMsg, { role: 'assistant', content: '' } as Message];
      const title =
        c.messages.length === 0
          ? typeof content === 'string'
            ? content.slice(0, 40) || 'Nueva conversación'
            : 'Conversación con archivos'
          : c.title;
      return { ...c, messages: newMessages, title, updatedAt: Date.now() };
    });

    setConversations(updatedConversations);
    setInput('');
    setAttachments([]);
    setIsLoading(true);

    // Preparar mensajes para enviar al backend
    const messagesToSend = updatedConversations
      .find((c) => c.id === currentId)!
      .messages.filter((m) => !(m.role === 'assistant' && m.content === ''));

    try {
      // ✅ [VERCEL] Usa API_URL; ✅ [LOCAL] envía personality
      const response = await fetch(`${API_URL}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: messagesToSend, personality }),
      });

      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      let assistantText = '';

      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value, { stream: true });
        const lines = chunk.split('\n\n');

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          try {
            const data = JSON.parse(line.slice(6)) as { type: string; text?: string };
            if (data.type === 'text' && data.text) {
              assistantText += data.text;
              setConversations((prev) =>
                prev.map((c) => {
                  if (c.id !== currentId) return c;
                  const newMessages = [...c.messages];
                  newMessages[newMessages.length - 1] = {
                    role: 'assistant',
                    content: assistantText,
                  };
                  return { ...c, messages: newMessages, updatedAt: Date.now() };
                })
              );
            }
          } catch {
            // ignorar fragmentos incompletos
          }
        }
      }
    } catch (error) {
      console.error('Error:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  // --- Filtro de búsqueda ---
  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const sorted = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt);
    if (!q) return sorted;
    return sorted.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.messages.some((m) =>
          typeof m.content === 'string'
            ? m.content.toLowerCase().includes(q)
            : m.content.some((p) => p.type === 'text' && p.text.toLowerCase().includes(q))
        )
    );
  }, [conversations, searchQuery]);

  // ✅ [LOCAL] Etiqueta legible de la personalidad activa
  const personalityLabel =
    PERSONALITY_OPTIONS.find((p) => p.value === personality)?.label ?? 'Asistente';

  console.log('API_URL:', API_URL);

  return (
    <div className="h-screen flex flex-col bg-linear-to-b from-[#f0f4ff] via-white to-[#e8f0fe]">
      {/* ✅ [VERCEL] Header con indicador de estado + ✅ [LOCAL] selector de personalidad */}
      <header className="flex items-center justify-between px-6 py-3 text-gray-700">
        <div className="flex items-center gap-3">
          <span className="font-medium text-lg">Gemini (V- Dev 3.0)</span>
          {/* ✅ [VERCEL] Indicador de salud */}
          <span
            className={`inline-flex items-center gap-1.5 text-xs px-2 py-1 rounded-full ${
              health === 'ok'
                ? 'bg-green-100 text-green-700'
                : health === 'checking'
                ? 'bg-yellow-100 text-yellow-700'
                : 'bg-red-100 text-red-700'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                health === 'ok'
                  ? 'bg-green-500'
                  : health === 'checking'
                  ? 'bg-yellow-500 animate-pulse'
                  : 'bg-red-500'
              }`}
            />
            {health === 'ok' ? 'Conectado' : health === 'checking' ? 'Verificando...' : 'Sin conexión'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {/* ✅ [LOCAL] Selector de personalidad */}
          <select
            value={personality}
            onChange={(e) => setPersonality(e.target.value as Personality)}
            className="px-3 py-1.5 text-sm rounded-full bg-white border border-gray-200 shadow-sm hover:bg-gray-50 outline-none cursor-pointer"
            title="Personalidad del bot"
            aria-label="Personalidad del bot"
          >
            {PERSONALITY_OPTIONS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.emoji} {p.label}
              </option>
            ))}
          </select>

          <button
            onClick={createNewConversation}
            className="px-3 py-1.5 text-sm rounded-full bg-white border border-gray-200 shadow-sm hover:bg-gray-50"
            title="Nueva conversación"
          >
            + Nuevo
          </button>
          <button
            onClick={() => setShowSearch(true)}
            className="p-2 rounded-full hover:bg-gray-100"
            title="Buscar conversaciones"
            aria-label="Buscar conversaciones"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="8"></circle>
              <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
            </svg>
          </button>
        </div>
      </header>

      {/* Modal de búsqueda de conversaciones (igual en ambos) */}
      {showSearch && (
        <div
          className="fixed inset-0 z-50 bg-black/30 flex items-start justify-center pt-20 px-4"
          onClick={() => setShowSearch(false)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 px-4 py-3 border-b">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="11" cy="11" r="8"></circle>
                <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
              </svg>
              <input
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar conversaciones"
                className="flex-1 outline-none text-gray-800"
              />
              <button
                onClick={() => setShowSearch(false)}
                className="p-1 rounded-full hover:bg-gray-100 text-gray-500"
                aria-label="Cerrar"
              >
                ✕
              </button>
            </div>

            <div className="max-h-96 overflow-y-auto">
              <div className="px-4 pt-3 pb-1 text-xs text-gray-400">Recientes</div>
              {filteredConversations.length === 0 ? (
                <div className="px-4 py-6 text-center text-sm text-gray-400">
                  No hay conversaciones
                </div>
              ) : (
                filteredConversations.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between px-4 py-2 hover:bg-gray-50 cursor-pointer group"
                    onClick={() => selectConversation(c.id)}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-gray-400 shrink-0">
                        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
                      </svg>
                      <span className="truncate text-sm text-gray-700">{c.title}</span>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteConversation(c.id);
                      }}
                      className="opacity-0 group-hover:opacity-100 text-gray-400 hover:text-red-500 text-sm px-1"
                      title="Eliminar"
                    >
                      ✕
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Área de mensajes (igual en ambos) */}
      <main className="flex-1 overflow-y-auto px-4">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center">
            <h1 className="text-3xl font-medium bg-linear-to-r from-blue-500 to-purple-500 bg-clip-text text-transparent mb-2">
              Hola de nuevo
            </h1>
            <p className="text-gray-500">¿En qué te puedo ayudar hoy?</p>
          </div>
        ) : (
          <div className="max-w-3xl mx-auto space-y-6 py-6">
            {messages.map((msg, i) => (
              <div
                key={i}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[80%] rounded-2xl px-4 py-3 ${
                    msg.role === 'user'
                      ? 'bg-blue-100 text-gray-900'
                      : 'bg-white text-gray-800 shadow-sm border border-gray-100'
                  }`}
                >
                  {msg.role === 'user' ? (
                    typeof msg.content === 'string' ? (
                      msg.content
                    ) : (
                      <div className="flex flex-col gap-2">
                        {msg.content.map((part, idx) =>
                          part.type === 'text' ? (
                            <span key={idx} className="whitespace-pre-wrap wrap-break-words">
                              {part.text}
                            </span>
                          ) : (
                            <img
                              key={idx}
                              src={part.image_url.url}
                              className="max-w-xs rounded-lg"
                            />
                          )
                        )}
                      </div>
                    )
                  ) : (
                    <div className="prose prose-sm max-w-none">
                      <ReactMarkdown>{msg.content as string}</ReactMarkdown>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {isLoading && (
              <div className="text-gray-400 text-sm animate-pulse">
                Gemini está escribiendo...
              </div>
            )}
            <div ref={bottomRef} />
          </div>
        )}
      </main>

      {/* Caja de entrada */}
      <footer className="px-4 pb-6">
        <div className="max-w-3xl mx-auto">
          {attachments.length > 0 && (
            <div className="flex gap-2 mb-2 flex-wrap">
              {attachments.map((a, i) => (
                <div
                  key={i}
                  className="relative group flex items-center gap-2 bg-white border rounded-xl px-3 py-2 shadow-sm"
                >
                  {a.kind === 'image' && a.dataUrl && (
                    <img src={a.dataUrl} className="w-8 h-8 object-cover rounded" />
                  )}
                  <span className="text-sm text-gray-600 truncate max-w-30">
                    {a.name}
                  </span>
                  <button
                    onClick={() => removeAttachment(i)}
                    className="text-gray-400 hover:text-red-500 text-sm"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-end gap-2 bg-white border border-gray-200 rounded-full shadow-md px-2 py-2 focus-within:shadow-lg transition">
            <button
              onClick={() => fileInputRef.current?.click()}
              className="p-2 rounded-full hover:bg-gray-100 text-gray-600"
              aria-label="Adjuntar"
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="12" y1="5" x2="12" y2="19"></line>
                <line x1="5" y1="12" x2="19" y2="12"></line>
              </svg>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={handleFileChange}
            />

            {/* ✅ [LOCAL] Placeholder dinámico según personalidad */}
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={1}
              placeholder={`Pregunta a Gemini (${personalityLabel})`}
              disabled={isLoading}
              className="flex-1 resize-none bg-transparent outline-none px-2 py-2 max-h-50 overflow-y-auto text-gray-800"
            />

            <button
              onClick={sendMessage}
              disabled={isLoading || (!input.trim() && attachments.length === 0)}
              className={`p-2 rounded-full transition ${
                isLoading || (!input.trim() && attachments.length === 0)
                  ? 'bg-gray-200 text-gray-400 cursor-not-allowed'
                  : 'bg-blue-600 text-white hover:bg-blue-700'
              }`}
              aria-label="Enviar"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="12" y1="19" x2="12" y2="5"></line>
                <polyline points="5 12 12 5 19 12"></polyline>
              </svg>
            </button>
          </div>

          <p className="text-center text-xs text-gray-400 mt-2">
            Gemini puede cometer errores. Verifica la información importante.
          </p>
          {/* ✅ [VERCEL] Firma del autor */}
          <p className="text-center text-xs text-gray-400 mt-2">
            ChatBot hecho por DJ, Ing. Software.
          </p>
        </div>
      </footer>
    </div>
  );
}

export default App;