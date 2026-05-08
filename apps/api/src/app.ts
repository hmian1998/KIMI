import compression from 'compression';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';
import { errorHandler, notFound } from './middleware/error.js';
import { apiRouter } from './routes/index.js';

export const app = express();

const configuredOrigins = env.CLIENT_URL.split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

function isPrivateLanHostname(hostname: string): boolean {
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)) {
    return true;
  }

  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostname)) {
    return true;
  }

  const lan172 = hostname.match(/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (lan172) {
    const secondOctet = Number(lan172[1]);
    return secondOctet >= 16 && secondOctet <= 31;
  }

  return hostname.endsWith('.local');
}

function isAllowedOrigin(origin: string): boolean {
  if (configuredOrigins.includes(origin)) {
    return true;
  }

  try {
    const url = new URL(origin);
    if (
      url.hostname === 'localhost' ||
      url.hostname === '127.0.0.1' ||
      (env.APP_MODE === 'local' && isPrivateLanHostname(url.hostname))
    ) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}

app.use(helmet());
app.use(
  cors({
    origin(origin, callback) {
      if (!origin) {
        callback(null, true);
        return;
      }

      if (isAllowedOrigin(origin)) {
        callback(null, true);
        return;
      }

      callback(new Error(`Origin not allowed by CORS: ${origin}`));
    },
    credentials: true
  })
);
app.use(compression());
app.use(express.json({ limit: '15mb' }));
app.use(morgan('dev'));

app.use('/api', apiRouter);

app.use(notFound);
app.use(errorHandler);
