import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { cors } from 'hono/cors';
import { OpenAI } from 'openai';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

// --- Cargar variables de entorno desde apps/api/.env ---
const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });
// -------------------------------------------------------

const app = new Hono();
app.use('/*', cors());

// Cliente apuntando a Google Gemini (compatible con SDK de OpenAI)
const ai = new OpenAI({
  apiKey: process.env.GEMINI_API_KEY,
  baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
});

// Health check básico: confirma que el backend responde
app.get('/health', (c) => {
  return c.json({ status: 'ok', timestamp: Date.now() });
});

// Health check con verificación de Gemini
app.get('/api/health', async (c) => {
  const hasKey = !!process.env.GEMINI_API_KEY;
  if (!hasKey) {
    return c.json({ status: 'error', message: 'GEMINI_API_KEY no configurada' }, 500);
  }
  try {
    const res = await ai.chat.completions.create({
      model: 'gemini-3.5-flash-lite',
      messages: [{ role: 'user', content: 'ping' }],
      max_tokens: 5,
    });
    return c.json({
      status: 'ok',
      gemini: 'connected',
      reply: res.choices[0]?.message?.content ?? '',
      timestamp: Date.now(),
    });
  } catch (error) {
    console.error('Health check error:', error);
    return c.json({
      status: 'error',
      gemini: 'disconnected',
      message: error instanceof Error ? error.message : 'Unknown error',
    }, 500);
  }
});

app.post('/api/chat', async (c) => {
  const { messages } = await c.req.json<{ messages: any[] }>();

  return streamSSE(c, async (stream) => {
    stream.onAbort(() => console.log('Stream abortado'));

    try {
      const response = await ai.chat.completions.create({
        model: 'gemini-3.5-flash-lite',
        messages: [
          { role: 'system', content: 'Eres un asistente útil y conciso.' },
          ...messages,
        ],
        stream: true,
      });

      for await (const chunk of response) {
        const text = chunk.choices[0]?.delta?.content;
        if (text) {
          await stream.writeSSE({ data: JSON.stringify({ type: 'text', text }) });
        }
        if (chunk.choices[0]?.finish_reason) {
          await stream.writeSSE({ data: JSON.stringify({ type: 'done' }) });
          break;
        }
      }
    } catch (error) {
      console.error(error);
      await stream.writeSSE({ data: JSON.stringify({ type: 'error', error: 'Error en generación' }) });
    }
  });
});

// Exportar la app para Vercel (serverless)
export default app;