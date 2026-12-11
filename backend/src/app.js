import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import authRoutes from './routes/authRoutes.js';
import incidentRoutes from './routes/incidentRoutes.js';
import resourceRoutes from './routes/resourceRoutes.js';
import teamRoutes from './routes/teamRoutes.js';
import serviceRoutes from './routes/serviceRoutes.js';
import { isMockMode } from './services/dataStore.js';

const app = express();
app.set('trust proxy', 1);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

const LOCALHOST_ORIGIN_PATTERN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

function getAllowedOrigins() {
  const isProd = process.env.NODE_ENV === 'production';
  const raw = process.env.CORS_ORIGIN ?? (isProd ? '' : 'http://localhost:5173');
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => Boolean(s) && s !== '*');
}

app.use(
  cors({
    origin: (origin, cb) => {
      // Allow non-browser / server-to-server requests that omit the Origin header
      if (!origin) {
        return cb(null, true);
      }

      const allowedOrigins = getAllowedOrigins();
      if (allowedOrigins.includes(origin)) {
        return cb(null, true);
      }

      // Allow localhost / 127.0.0.1 preview ports in non-production environments only
      if (process.env.NODE_ENV !== 'production' && LOCALHOST_ORIGIN_PATTERN.test(origin)) {
        return cb(null, true);
      }

      // Reject unauthorized browser origins without triggering a 500 error
      return cb(null, false);
    },
    credentials: false,
    methods: ['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);

app.use(express.json({ limit: '5mb' }));

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'ResQCloud Emergency Response API',
    mode: isMockMode() ? 'mock' : 'aws',
    timestamp: new Date().toISOString(),
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/incidents', incidentRoutes);
app.use('/api/resources', resourceRoutes);
app.use('/api/teams', teamRoutes);
app.use('/api', serviceRoutes);

app.use((req, res) => {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.originalUrl}` });
});

app.use((err, req, res, _next) => {
  console.error('Unhandled API Error:', err);
  res.status(err.status || 500).json({
    error: err.message || 'Internal server error',
  });
});

export default app;
