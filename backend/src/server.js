import dotenv from 'dotenv';
dotenv.config();

import app from './app.js';
import { getJwtSecret } from './middleware/auth.js';
import { isMockMode } from './services/dataStore.js';

getJwtSecret();

const PORT = Number(process.env.PORT) || 5000;

app.listen(PORT, () => {
  console.log(
    `[ResQCloud API] Running on http://localhost:${PORT} (mode: ${isMockMode() ? 'MOCK' : 'AWS'})`
  );
});
