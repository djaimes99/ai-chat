import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { cors } from 'hono/cors';
import { serve } from '@hono/node-server';
import { OpenAI } from 'openai';

// --- Cargar variables de entorno desde apps/api/.env ---
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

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

app.post('/api/chat', async (c) => {
  const { messages } = await c.req.json<{ messages: any[] }>();

  return streamSSE(c, async (stream) => {
    // Si el usuario cierra la pestaña o pulsa Detener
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

// Arrancar el servidor en el puerto 3000
serve({ fetch: app.fetch, port: 3000 }, (info) => {
  console.log(`API corriendo en http://localhost:${info.port}`);
});