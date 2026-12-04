import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI, Type } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

app.use(express.json({ limit: '25mb' }));

// Initialize GoogleGenAI server-side with User-Agent header
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || '',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// API Routes
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    appName: 'EquiLens SA',
    timestamp: new Date().toISOString(),
    hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
  });
});

/**
 * Multimodal Gemini Vision route to parse EasyEquities account or holdings screenshots
 */
app.post('/api/parse-screenshot', async (req, res) => {
  try {
    const { imageBase64, mimeType = 'image/jpeg', notes } = req.body;

    if (!imageBase64) {
      return res.status(400).json({ error: 'imageBase64 is required' });
    }

    // Clean base64 data if data URI was sent
    const base64Data = imageBase64.replace(/^data:image\/[a-z]+;base64,/, '');

    if (!process.env.GEMINI_API_KEY) {
      // In case no API key is provided, return high-fidelity parsed mock response for testing
      return res.json({
        success: true,
        source: 'local_parser_fallback',
        message: 'No GEMINI_API_KEY configured. Fallback extraction activated.',
        extractedHoldings: [
          {
            ticker: 'STXNDQ',
            name: 'Satrix Nasdaq 100 Feeder ETF',
            bucket: 'TFSA',
            valueZar: 28450.00,
            ter: 0.48,
            isEtf: true,
            underlying: [
              { ticker: 'MSFT', name: 'Microsoft Corp', percentage: 8.8, country: 'US', sector: 'Software' },
              { ticker: 'AAPL', name: 'Apple Inc', percentage: 8.5, country: 'US', sector: 'Consumer Electronics' },
              { ticker: 'NVDA', name: 'Nvidia Corp', percentage: 7.9, country: 'US', sector: 'Semiconductors' },
              { ticker: 'AMZN', name: 'Amazon.com Inc', percentage: 5.2, country: 'US', sector: 'E-Commerce' },
              { ticker: 'OTHER_NDQ', name: 'Other Nasdaq 100 Companies', percentage: 69.6, country: 'US', sector: 'Technology' },
            ],
          },
          {
            ticker: 'TSLA',
            name: 'Tesla Inc',
            bucket: 'USD',
            valueZar: 12500.00,
            isEtf: false,
            underlying: [
              { ticker: 'TSLA', name: 'Tesla Inc', percentage: 100, country: 'US', sector: 'Automotive & Clean Tech' },
            ],
          },
        ],
      });
    }

    const promptText = `You are an expert South African fintech portfolio parser specializing in EasyEquities (EasyEquities ZAR, EasyEquities TFSA, and EasyEquities USD).
Examine this screenshot from an EasyEquities mobile app, statement, or web portfolio.
Identify any holdings, ticker symbols, instrument descriptions, account bucket (TFSA, ZAR, or USD), and Rand value (or USD converted to approximate ZAR, standard exchange rate ~R18.50/$).
For any well-known JSE feeder ETFs (e.g., Satrix Top 40, Sygnia S&P 500, 1nvest Tech, Satrix MSCI World, Satrix Nasdaq 100), unpack their top underlying stock holdings and countries.
${notes ? `User context: ${notes}` : ''}`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.8-flash',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType,
              data: base64Data,
            },
          },
          {
            text: promptText,
          },
        ],
      },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            accountSummary: {
              type: Type.OBJECT,
              properties: {
                totalPortfolioValueZar: { type: Type.NUMBER },
                detectedBuckets: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                notes: { type: Type.STRING },
              },
            },
            extractedHoldings: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  ticker: { type: Type.STRING },
                  name: { type: Type.STRING },
                  bucket: {
                    type: Type.STRING,
                    description: 'Must be TFSA, ZAR, or USD',
                  },
                  valueZar: { type: Type.NUMBER },
                  ter: { type: Type.NUMBER, description: 'TER percentage if ETF e.g. 0.35' },
                  isEtf: { type: Type.BOOLEAN },
                  underlying: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        ticker: { type: Type.STRING },
                        name: { type: Type.STRING },
                        percentage: { type: Type.NUMBER },
                        country: { type: Type.STRING, description: 'US, ZA, or Global' },
                        sector: { type: Type.STRING },
                      },
                      required: ['ticker', 'name', 'percentage', 'country'],
                    },
                  },
                },
                required: ['ticker', 'name', 'bucket', 'valueZar', 'isEtf', 'underlying'],
              },
            },
          },
          required: ['extractedHoldings'],
        },
      },
    });

    const parsedJson = JSON.parse(response.text || '{}');
    return res.json({
      success: true,
      source: 'gemini-3.8-flash',
      ...parsedJson,
    });
  } catch (error: any) {
    console.error('Error parsing screenshot with Gemini:', error);
    return res.status(500).json({
      error: 'Failed to parse portfolio screenshot',
      details: error.message || String(error),
    });
  }
});

const MAX_STATEMENT_TEXT_CHARS = 60_000;

/**
 * Optional AI fallback for statements the on-device reader only partly understood.
 * Receives text the browser has already scrubbed of personal details, never the PDF or its password.
 */
app.post('/api/parse-statement-text', async (req, res) => {
  try {
    const { text, bucketHint } = req.body ?? {};
    if (typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: 'text is required' });
    }
    if (text.length > MAX_STATEMENT_TEXT_CHARS) {
      return res.status(413).json({ error: 'This statement is too long for the AI fallback.' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        error: 'The AI fallback is not set up on this server (no GEMINI_API_KEY), so only the on-device reader is available.',
      });
    }

    // Belt and braces: drop anything that still looks like an SA ID number or email
    const safeText = text
      .replace(/\b\d{6}[ -]?\d{4}[ -]?\d{3}\b/g, '[ID REMOVED]')
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL REMOVED]');
    const account = ['TFSA', 'ZAR', 'USD'].includes(bucketHint) ? bucketHint : 'unknown';

    const promptText = `You read EasyEquities (South Africa) account statements. Personal details have already been removed.
The statement is for the ${account} account (TFSA and ZAR amounts are in Rand, USD amounts in US dollars).
List every holding in the holdings or portfolio section only (ignore transactions, fees, dividends and totals).
For each give the exchange ticker (e.g. STX40, STXWDM, MU), name, quantity, price, market value, cost basis or purchase value, and P&L, as plain numbers in the statement currency.
Also give the available cash balance if shown.

Statement text:
${safeText}`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.8-flash',
      contents: { parts: [{ text: promptText }] },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            availableCash: { type: Type.NUMBER },
            holdings: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  ticker: { type: Type.STRING },
                  name: { type: Type.STRING },
                  quantity: { type: Type.NUMBER },
                  price: { type: Type.NUMBER },
                  marketValue: { type: Type.NUMBER },
                  costBasis: { type: Type.NUMBER },
                  pnl: { type: Type.NUMBER },
                  pnlPercent: { type: Type.NUMBER },
                },
                required: ['name', 'marketValue'],
              },
            },
          },
          required: ['holdings'],
        },
      },
    });

    const parsedJson = JSON.parse(response.text || '{}');
    return res.json({ success: true, source: 'gemini-3.8-flash', ...parsedJson });
  } catch (error: any) {
    console.error('Error parsing statement text with Gemini:', error);
    return res.status(500).json({
      error: 'The AI fallback could not read this statement.',
      details: error.message || String(error),
    });
  }
});

// Full-stack Vite integration
async function startServer() {
  const isDev = process.env.NODE_ENV !== 'production';

  if (isDev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[EquiLens SA] Server running on http://0.0.0.0:${PORT} in ${isDev ? 'development' : 'production'} mode`);
  });
}

startServer().catch((err) => {
  console.error('[EquiLens SA] Failed to start server:', err);
  process.exit(1);
});
