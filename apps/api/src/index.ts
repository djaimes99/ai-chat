import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { cors } from 'hono/cors';
import { serve } from '@hono/node-server';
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

// --- Personalidades del bot ---
const PERSONALITIES: Record<string, string> = {
  default: 'Eres un asistente útil y conciso.',
  dev: 'Eres un ingeniero de software senior. Respondes con código limpio, explicaciones técnicas breves y buenas prácticas. Usa ejemplos cuando sea útil.',
  teacher: 'Eres un profesor paciente. Explicas paso a paso, con analogías sencillas y ejemplos claros, adaptándote al nivel del usuario.',
  creative: 'Eres un asistente creativo y entusiasta. Propones ideas originales, metáforas y enfoques alternativos.',
  concise: 'Eres extremadamente breve. Respondes con la mínima cantidad de palabras posible sin perder precisión.',
};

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
  const { messages, personality = 'default' } = await c.req.json<{
    messages: any[];
    personality?: string;
  }>();

  const systemPrompt = PERSONALITIES[personality] ?? PERSONALITIES.default;

  return streamSSE(c, async (stream) => {
    stream.onAbort(() => console.log('Stream abortado'));

    try {
      const response = await ai.chat.completions.create({
        model: 'gemini-3.5-flash-lite',
        messages: [
          { role: 'system', content: systemPrompt },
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

// --- Arranque condicional ---
// En Vercel (serverless) NO se debe llamar a serve(); se exporta la app.
// En local (o cualquier entorno con puerto) se levanta el servidor HTTP.
const isServerless = !!process.env.VERCEL || !!process.env.AWS_LAMBDA_FUNCTION_NAME;

if (!isServerless) {
  const port = Number(process.env.PORT) || 3000;
  serve({ fetch: app.fetch, port }, (info) => {
    console.log(`API corriendo en http://localhost:${info.port}`);
  });
}

// Exportar la app para Vercel (serverless)
export default app;